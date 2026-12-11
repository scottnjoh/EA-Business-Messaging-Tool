import type { SupabaseClient } from '@supabase/supabase-js';
import { MAX_MESSAGE_LENGTH, normaliseBody } from './chatRules';
import type { ChatApi, ChatEvent, Conversation, FileMeta, MemberRole, Message, PostingPolicy } from './types';
import { fileProblem } from './files';

/** Supabase chat. Row level security (supabase/migrations/..._chat.sql) enforces membership. */

interface MessageRow {
  id: string;
  conversation_id: string;
  author_id: string;
  parent_id: string | null;
  body: string;
  created_at: string;
  edited_at: string | null;
  deleted_at: string | null;
  reactions?: { emoji: string; user_id: string }[];
  files?: FileRow[];
}

interface FileRow {
  id: string;
  conversation_id: string;
  message_id: string | null;
  uploader_id: string;
  name: string;
  mime: string;
  size: number;
  created_at: string;
}
const FILE_COLS = 'id,conversation_id,message_id,uploader_id,name,mime,size,created_at';
const toFile = (r: FileRow): FileMeta => ({
  id: r.id, conversationId: r.conversation_id, messageId: r.message_id, uploaderId: r.uploader_id,
  name: r.name, mime: r.mime, size: Number(r.size), createdAt: r.created_at,
});

interface ConversationRow {
  id: string;
  kind: 'channel' | 'group' | 'dm';
  name: string;
  topic: string | null;
  is_private: boolean;
  pinned_message_id: string | null;
  allow_calls: boolean;
  allow_screen_share: boolean;
  allow_files: boolean;
  posting: PostingPolicy;
  conversation_members: { user_id: string; last_read_at: string; role: MemberRole; muted: boolean }[];
}

const MESSAGE_SELECT = `id,conversation_id,author_id,parent_id,body,created_at,edited_at,deleted_at,reactions(emoji,user_id),files(${FILE_COLS})`;
const CONVERSATION_SELECT =
  'id,kind,name,topic,is_private,pinned_message_id,allow_calls,allow_screen_share,allow_files,posting,conversation_members(user_id,last_read_at,role,muted)';

const toMessage = (r: MessageRow): Message => {
  const reactions: Record<string, string[]> = {};
  for (const x of r.reactions ?? []) (reactions[x.emoji] ??= []).push(x.user_id);
  return {
    id: r.id,
    conversationId: r.conversation_id,
    authorId: r.author_id,
    parentId: r.parent_id,
    body: r.body,
    createdAt: r.created_at,
    editedAt: r.edited_at,
    deletedAt: r.deleted_at,
    reactions,
    files: (r.files ?? []).map(toFile).sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
  };
};

const toConversation = (r: ConversationRow): Conversation => ({
  id: r.id,
  kind: r.kind,
  name: r.name,
  topic: r.topic,
  isPrivate: r.is_private,
  pinnedMessageId: r.pinned_message_id,
  memberIds: r.conversation_members.map((m) => m.user_id),
  lastReadAt: Object.fromEntries(r.conversation_members.map((m) => [m.user_id, m.last_read_at])),
  roles: Object.fromEntries(r.conversation_members.map((m) => [m.user_id, m.role])),
  mutedBy: r.conversation_members.filter((m) => m.muted).map((m) => m.user_id),
  allowCalls: r.allow_calls,
  allowScreenShare: r.allow_screen_share,
  allowFiles: r.allow_files,
  posting: r.posting,
});

function check<T>(res: { data: T | null; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data as T;
}

export function createSupabaseChat(sb: SupabaseClient, userId: string): ChatApi {
  const getMessage = async (id: string) => toMessage(check(await sb.from('messages').select(MESSAGE_SELECT).eq('id', id).single<MessageRow>()));
  // Last known state of each conversation, so a member-row update can tell a role or
  // mute change (re-read the conversation) from a read receipt (cheap event).
  const known = new Map<string, Conversation>();
  const remember = (c: Conversation) => (known.set(c.id, c), c);
  const getConversation = async (id: string) =>
    remember(toConversation(check(await sb.from('conversations').select(CONVERSATION_SELECT).eq('id', id).single<ConversationRow>())));

  // One workspace-wide broadcast channel carries typing signals (they are never stored).
  const typing = sb.channel('typing:workspace', { config: { broadcast: { self: false } } });
  let typingReady = false;
  const typingListeners = new Set<(e: ChatEvent) => void>();
  typing
    .on('broadcast', { event: 'typing' }, ({ payload }) => {
      const p = payload as { conversationId: string; userId: string };
      typingListeners.forEach((l) => l({ type: 'typing', conversationId: p.conversationId, userId: p.userId }));
    })
    .subscribe((s) => (typingReady = s === 'SUBSCRIBED'));

  /** Call the "files" Edge Function (supabase/functions/files). */
  async function callFiles<T = unknown>(body: Record<string, unknown>): Promise<T> {
    const { data, error } = await sb.functions.invoke('files', { body });
    if (error) {
      let msg = 'File storage isn’t reachable right now.';
      try {
        const j = await (error as { context?: Response }).context?.json();
        if (j?.error) msg = j.error;
      } catch {
        /* keep the general message */
      }
      throw new Error(msg);
    }
    return data as T;
  }

  return {
    async listConversations() {
      // RLS also returns public channels you haven't joined; keep only yours.
      const rows = check(await sb.from('conversations').select(CONVERSATION_SELECT).returns<ConversationRow[]>());
      return rows.map(toConversation).filter((c) => c.memberIds.includes(userId)).map(remember);
    },
    async openDm(other) {
      const id = check(await sb.rpc('open_dm', { other })) as string;
      return getConversation(id);
    },
    async listMessages(conversationId) {
      const rows = check(
        await sb.from('messages').select(MESSAGE_SELECT).eq('conversation_id', conversationId).order('created_at', { ascending: true }).limit(1000).returns<MessageRow[]>(),
      );
      return rows.map(toMessage);
    },
    async sendMessage(conversationId, body, parentId = null, fileIds = []) {
      const text = normaliseBody(body);
      if (fileIds.length) {
        // Messages with files go through send_message(), which attaches them in one step.
        if (text.length > MAX_MESSAGE_LENGTH) throw new Error(`Messages can be up to ${MAX_MESSAGE_LENGTH} characters.`);
        const id = check(await sb.rpc('send_message', { conv: conversationId, body: text, parent: parentId, file_ids: fileIds })) as string;
        void sb.rpc('mark_read', { conv: conversationId });
        return getMessage(id);
      }
      if (!text) throw new Error('Message is empty.');
      if (text.length > MAX_MESSAGE_LENGTH) throw new Error(`Messages can be up to ${MAX_MESSAGE_LENGTH} characters.`);
      const row = check(
        await sb.from('messages').insert({ conversation_id: conversationId, body: text, parent_id: parentId }).select(MESSAGE_SELECT).single<MessageRow>(),
      );
      void sb.rpc('mark_read', { conv: conversationId });
      return toMessage(row);
    },
    async editMessage(id, body) {
      const text = normaliseBody(body);
      if (!text || text.length > MAX_MESSAGE_LENGTH) throw new Error('Message must be 1 to 4000 characters.');
      check(await sb.from('messages').update({ body: text }).eq('id', id));
    },
    async deleteMessage(id) {
      check(await sb.from('messages').update({ deleted_at: new Date().toISOString() }).eq('id', id));
    },
    async toggleReaction(messageId, emoji) {
      const existing = check(
        await sb.from('reactions').select('emoji').eq('message_id', messageId).eq('user_id', userId).eq('emoji', emoji).maybeSingle(),
      );
      if (existing) check(await sb.from('reactions').delete().eq('message_id', messageId).eq('user_id', userId).eq('emoji', emoji));
      else check(await sb.from('reactions').insert({ message_id: messageId, emoji }));
    },
    async markRead(conversationId) {
      check(await sb.rpc('mark_read', { conv: conversationId }));
    },
    sendTyping(conversationId) {
      if (typingReady) void typing.send({ type: 'broadcast', event: 'typing', payload: { conversationId, userId } });
    },
    async search(query) {
      const q = query.trim();
      if (!q) return [];
      const rows = check(await sb.rpc('search_messages', { q })) as MessageRow[];
      return rows.map((r) => ({ message: toMessage(r), conversationId: r.conversation_id }));
    },
    async uploadFile(conversationId, file, onProgress) {
      const problem = fileProblem(file);
      if (problem) throw new Error(problem);
      const id = check(
        await sb.rpc('begin_upload', { conv: conversationId, file_name: file.name, file_mime: file.type || 'application/octet-stream', file_size: file.size }),
      ) as string;
      const { url, contentType } = await callFiles<{ url: string; contentType: string }>({ action: 'upload', fileId: id });
      await putWithProgress(url, file, contentType, onProgress);
      await callFiles({ action: 'finish', fileId: id });
      return toFile(check(await sb.from('files').select(FILE_COLS).eq('id', id).single<FileRow>()));
    },
    async fileUrl(fileId, inline) {
      return (await callFiles<{ url: string }>({ action: 'download', fileId, inline })).url;
    },
    async listFiles() {
      const rows = check(
        await sb.from('files').select(FILE_COLS).not('message_id', 'is', null).order('created_at', { ascending: false }).limit(500).returns<FileRow[]>(),
      );
      return rows.map(toFile);
    },
    async storageUsed() {
      return Number(check(await sb.rpc('storage_used')) ?? 0);
    },
    async createGroup(g) {
      const id = check(
        await sb.rpc('create_group', {
          group_name: g.name.trim(), is_private: g.isPrivate, member_ids: g.memberIds, description: g.description?.trim() || null,
          allow_calls: g.allowCalls, allow_screen_share: g.allowScreenShare, allow_files: g.allowFiles,
        }),
      ) as string;
      return getConversation(id);
    },
    async createChannel(name, isPrivate, description) {
      const id = check(await sb.rpc('create_channel', { channel_name: name.trim().toLowerCase(), is_private: isPrivate, description: description?.trim() || null })) as string;
      return getConversation(id);
    },
    async browse() {
      // RLS lets you read public channels and groups and their member lists.
      const rows = check(await sb.from('conversations').select(CONVERSATION_SELECT).neq('kind', 'dm').eq('is_private', false).returns<ConversationRow[]>());
      return rows
        .map(toConversation)
        .filter((c) => !c.memberIds.includes(userId))
        .map((conversation) => ({ conversation, memberCount: conversation.memberIds.length }));
    },
    async join(id) {
      check(await sb.rpc('join_conversation', { conv: id }));
      return getConversation(id);
    },
    async leave(id) {
      check(await sb.rpc('leave_conversation', { conv: id }));
    },
    async addMembers(id, userIds) {
      check(await sb.rpc('add_members', { conv: id, user_ids: userIds }));
    },
    async removeMember(id, member) {
      check(await sb.rpc('remove_member', { conv: id, member }));
    },
    async setRole(id, member, role) {
      check(await sb.rpc('set_member_role', { conv: id, member, new_role: role }));
    },
    async updateConversation(id, st) {
      check(
        await sb.rpc('update_conversation', {
          conv: id,
          new_name: st.name ?? null,
          // An empty string clears the description; null means "leave it".
          new_topic: 'topic' in st ? (st.topic ?? '') : null,
          new_is_private: st.isPrivate ?? null,
          new_allow_calls: st.allowCalls ?? null,
          new_allow_screen_share: st.allowScreenShare ?? null,
          new_allow_files: st.allowFiles ?? null,
          new_posting: st.posting ?? null,
        }),
      );
    },
    async setMuted(id, muted) {
      check(await sb.rpc('set_muted', { conv: id, is_muted: muted }));
    },
    subscribe(onEvent) {
      typingListeners.add(onEvent);
      // Row changes arrive only for rows RLS lets you read. We re-read the affected
      // message or conversation so the event always carries the full, current state.
      // Re-read a conversation; if you can no longer see it (or left), say it was removed.
      const refresh = (id: string) =>
        void getConversation(id).then(
          (conversation) => onEvent(conversation.memberIds.includes(userId) ? { type: 'conversation', conversation } : { type: 'removed', conversationId: id }),
          () => {},
        );
      const ch = sb
        .channel(`chat:${userId}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'messages' }, (p) => {
          const id = (p.new as { id?: string }).id ?? (p.old as { id?: string }).id;
          if (id) void getMessage(id).then((message) => onEvent({ type: 'message', message }), () => {});
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'reactions' }, (p) => {
          const id = (p.new as { message_id?: string }).message_id ?? (p.old as { message_id?: string }).message_id;
          if (id) void getMessage(id).then((message) => onEvent({ type: 'message', message }), () => {});
        })
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'conversation_members' }, (p) => {
          const r = p.new as { conversation_id: string; user_id: string; last_read_at: string; role: string; muted: boolean };
          const c = known.get(r.conversation_id);
          if (c && (c.roles[r.user_id] !== r.role || c.mutedBy.includes(r.user_id) !== r.muted)) refresh(r.conversation_id);
          else onEvent({ type: 'read', conversationId: r.conversation_id, userId: r.user_id, at: r.last_read_at });
        })
        .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'conversation_members' }, (p) => {
          const r = p.old as { conversation_id: string; user_id: string };
          if (r.user_id === userId) onEvent({ type: 'removed', conversationId: r.conversation_id });
          else refresh(r.conversation_id);
        })
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'conversations' }, (p) => {
          refresh((p.new as { id: string }).id);
        })
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'conversation_members' }, (p) => {
          refresh((p.new as { conversation_id: string }).conversation_id);
        })
        .subscribe();
      return () => {
        typingListeners.delete(onEvent);
        void sb.removeChannel(ch);
      };
    },
  };
}

/** Upload straight to storage with a signed link, reporting progress (fetch can't report upload progress). */
function putWithProgress(url: string, file: File, contentType: string, onProgress?: (f: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.setRequestHeader('Content-Type', contentType);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error('Upload failed. Please try again.')));
    xhr.onerror = () => reject(new Error('Upload failed. Check your connection.'));
    xhr.send(file);
  });
}
