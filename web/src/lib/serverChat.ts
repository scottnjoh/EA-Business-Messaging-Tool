import { MAX_MESSAGE_LENGTH, normaliseBody } from './chatRules';
import type { ChatApi, ChatEvent, Conversation, FileMeta, MemberRole, Message, PostingPolicy } from './types';
import { fileProblem } from './files';
import type { ServerApi } from './serverApi';

/** Chat on the EA Meet server. The database's rules (server/db/migrations) enforce membership. */

export interface MessageRow {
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
const toFile = (r: FileRow): FileMeta => ({
  id: r.id, conversationId: r.conversation_id, messageId: r.message_id, uploaderId: r.uploader_id,
  name: r.name, mime: r.mime, size: Number(r.size), createdAt: r.created_at,
});

interface ConversationRow {
  id: string;
  kind: 'channel' | 'group' | 'dm';
  workspace_id: string;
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

export const toMessage = (r: MessageRow): Message => {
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
  workspaceId: r.workspace_id,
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

/** Chat inside one workspace: lists, creates and live updates are limited to it. */
export function createServerChat(api: ServerApi, userId: string, workspaceId: string): ChatApi {
  const getMessage = async (id: string) => {
    const row = await api.rpc<MessageRow | null>('get_message', { mid: id });
    if (!row) throw new Error('That message isn’t available.');
    return toMessage(row);
  };
  // Last known state of each conversation, so a member-row update can tell a role or
  // mute change (re-read the conversation) from a read receipt (cheap event).
  const known = new Map<string, Conversation>();
  const remember = (c: Conversation) => (known.set(c.id, c), c);
  const getConversation = async (id: string) => {
    const row = await api.rpc<ConversationRow | null>('get_conversation', { cid: id });
    if (!row) throw new Error('That conversation isn’t available.');
    return remember(toConversation(row));
  };
  const listMine = async () =>
    // The rules also return public channels you haven't joined; keep only yours.
    (await api.rpc<ConversationRow[]>('list_conversations', { ws: workspaceId })).map(toConversation).filter((c) => c.memberIds.includes(userId)).map(remember);

  return {
    listConversations: listMine,
    async openDm(other) {
      return getConversation(await api.rpc<string>('open_dm', { ws: workspaceId, other }));
    },
    async listMessages(conversationId) {
      return (await api.rpc<MessageRow[]>('list_messages', { conv: conversationId })).map(toMessage);
    },
    async sendMessage(conversationId, body, parentId = null, fileIds = []) {
      const text = normaliseBody(body);
      if (text.length > MAX_MESSAGE_LENGTH) throw new Error(`Messages can be up to ${MAX_MESSAGE_LENGTH} characters.`);
      let id: string;
      if (fileIds.length) {
        // Messages with files go through send_message(), which attaches them in one step.
        id = await api.rpc<string>('send_message', { conv: conversationId, body: text, parent: parentId, file_ids: fileIds });
      } else {
        if (!text) throw new Error('Message is empty.');
        id = await api.rpc<string>('post_message', { conv: conversationId, body: text, parent: parentId });
      }
      void api.rpc('mark_read', { conv: conversationId }).catch(() => {});
      return getMessage(id);
    },
    async editMessage(id, body) {
      const text = normaliseBody(body);
      if (!text || text.length > MAX_MESSAGE_LENGTH) throw new Error('Message must be 1 to 4000 characters.');
      await api.rpc('edit_message', { mid: id, new_body: text });
    },
    async deleteMessage(id) {
      await api.rpc('delete_message', { mid: id });
    },
    async deleteFile(fileId) {
      const f = await api.rpc<FileRow | null>('get_file', { fid: fileId });
      await api.rpc('delete_file', { fid: fileId });
      return f?.message_id ? getMessage(f.message_id) : null;
    },
    async toggleReaction(messageId, emoji) {
      await api.rpc('toggle_reaction', { mid: messageId, reaction: emoji });
    },
    async markRead(conversationId) {
      await api.rpc('mark_read', { conv: conversationId });
    },
    sendTyping(conversationId) {
      if (api.currentConnectionId()) void api.post('/realtime/typing', { conversationId }).catch(() => {});
    },
    async search(query) {
      const q = query.trim();
      if (!q) return [];
      const rows = (await api.rpc<MessageRow[]>('search_messages', { q })).filter((r) => known.get(r.conversation_id)?.workspaceId === workspaceId);
      return rows.map((r) => ({ message: toMessage(r), conversationId: r.conversation_id }));
    },
    async uploadFile(conversationId, file, onProgress) {
      const problem = fileProblem(file);
      if (problem) throw new Error(problem);
      const id = await api.rpc<string>('begin_upload', { conv: conversationId, file_name: file.name, file_mime: file.type || 'application/octet-stream', file_size: file.size });
      const row = await api.rpc<FileRow | null>('get_file', { fid: id });
      if (!row) throw new Error('Upload failed. Please try again.');
      onProgress?.(0.02);
      // The bytes go to the server, which only accepts them for your own pending upload and
      // keeps them at <conversation>/<file id>. It serves them back as a download unless they
      // are an image or a PDF, so nothing uploaded can open as a web page.
      try {
        await api.upload('PUT', `/files/${id}/content`, file, (f) => onProgress?.(0.02 + f * 0.96));
      } catch {
        throw new Error('Upload failed. Please try again.');
      }
      await api.rpc('finish_upload', { fid: id });
      onProgress?.(1);
      return toFile(row);
    },
    async fileUrl(fileId, inline) {
      try {
        return (await api.post<{ url: string }>(`/files/${fileId}/url`, { inline })).url;
      } catch {
        throw new Error('That file isn’t available.');
      }
    },
    async listFiles() {
      return (await api.rpc<FileRow[]>('list_files', { ws: workspaceId })).map(toFile);
    },
    async storageUsed() {
      return Number((await api.rpc<number | null>('storage_used', { ws: workspaceId })) ?? 0);
    },
    async createGroup(g) {
      const id = await api.rpc<string>('create_group', {
        ws: workspaceId,
        group_name: g.name.trim(), is_private: g.isPrivate, member_ids: g.memberIds, description: g.description?.trim() || null,
        allow_calls: g.allowCalls, allow_screen_share: g.allowScreenShare, allow_files: g.allowFiles,
      });
      return getConversation(id);
    },
    async createChannel(name, isPrivate, description) {
      const id = await api.rpc<string>('create_channel', { ws: workspaceId, channel_name: name.trim().toLowerCase(), is_private: isPrivate, description: description?.trim() || null });
      return getConversation(id);
    },
    async browse() {
      // The rules let you read public channels and groups and their member lists.
      const rows = await api.rpc<ConversationRow[]>('list_conversations', { ws: workspaceId });
      return rows
        .filter((r) => r.kind !== 'dm' && !r.is_private)
        .map(toConversation)
        .filter((c) => !c.memberIds.includes(userId))
        .map((conversation) => ({ conversation, memberCount: conversation.memberIds.length }));
    },
    async join(id) {
      await api.rpc('join_conversation', { conv: id });
      return getConversation(id);
    },
    async leave(id) {
      await api.rpc('leave_conversation', { conv: id });
    },
    async addMembers(id, userIds) {
      await api.rpc('add_members', { conv: id, user_ids: userIds });
    },
    async removeMember(id, member) {
      await api.rpc('remove_member', { conv: id, member });
    },
    async setRole(id, member, role) {
      await api.rpc('set_member_role', { conv: id, member, new_role: role });
    },
    async updateConversation(id, st) {
      await api.rpc('update_conversation', {
        conv: id,
        new_name: st.name ?? null,
        // An empty string clears the description; null means "leave it".
        new_topic: 'topic' in st ? (st.topic ?? '') : null,
        new_is_private: st.isPrivate ?? null,
        new_allow_calls: st.allowCalls ?? null,
        new_allow_screen_share: st.allowScreenShare ?? null,
        new_allow_files: st.allowFiles ?? null,
        new_posting: st.posting ?? null,
      });
    },
    async setMuted(id, muted) {
      await api.rpc('set_muted', { conv: id, is_muted: muted });
    },
    subscribe(send) {
      // Only pass on what belongs to this workspace (changes arrive from all of yours).
      const inHere = (cid: string) => known.get(cid)?.workspaceId === workspaceId;
      const onEvent = (e: ChatEvent) => {
        if (e.type === 'conversation') { if (e.conversation.workspaceId === workspaceId) send(e); }
        else if (e.type === 'message') { if (inHere(e.message.conversationId)) send(e); }
        else if (e.type === 'read' || e.type === 'typing' || e.type === 'removed') { if (inHere(e.conversationId)) send(e); }
        else send(e);
      };
      // Changes arrive only for conversations you may see. We re-read the affected message
      // or conversation so the event always carries the full, current state.
      // Re-read a conversation; if you can no longer see it (or left), say it was removed.
      const refresh = (id: string) =>
        void getConversation(id).then(
          (conversation) => onEvent(conversation.memberIds.includes(userId) ? { type: 'conversation', conversation } : { type: 'removed', conversationId: id }),
          () => {
            if (known.has(id)) onEvent({ type: 'removed', conversationId: id });
          },
        );
      const message = (id: unknown) => {
        if (typeof id === 'string') void getMessage(id).then((m) => onEvent({ type: 'message', message: m }), () => {});
      };
      // When the live connection was away (sleep, lost network): catch up on what was missed.
      let lastSeen = new Date().toISOString();
      const catchUp = () => {
        const since = new Date(Date.parse(lastSeen) - 30_000).toISOString();
        void listMine().then((list) => list.forEach((conversation) => onEvent({ type: 'conversation', conversation })), () => {});
        void api.rpc<MessageRow[]>('messages_since', { since }).then((rows) => rows.forEach((r) => onEvent({ type: 'message', message: toMessage(r) })), () => {});
      };
      return api.live((e) => {
        if (e.k === 'typing') return onEvent({ type: 'typing', conversationId: e.conversationId, userId: e.userId });
        if (e.k === 'down') return void (lastSeen = new Date().toISOString());
        if (e.k === 'resync' || (e.k === 'hello' && e.again)) return catchUp();
        if (e.k !== 'db') return;
        const now = e.new as Record<string, string | boolean | undefined>;
        const old = e.old as Record<string, string | undefined>;
        if (e.t === 'messages') message(now.id ?? old.id);
        else if (e.t === 'reactions') message(now.message_id ?? old.message_id);
        else if (e.t === 'conversations' && e.op === 'UPDATE') refresh(now.id as string);
        else if (e.t === 'conversation_members') {
          const conv = (now.conversation_id ?? old.conversation_id) as string;
          if (e.op === 'INSERT') refresh(conv);
          else if (e.op === 'DELETE') {
            if (old.user_id === userId) onEvent({ type: 'removed', conversationId: conv });
            else refresh(conv);
          } else {
            const c = known.get(conv);
            const who = now.user_id as string;
            if (c && (c.roles[who] !== now.role || c.mutedBy.includes(who) !== now.muted)) refresh(conv);
            else onEvent({ type: 'read', conversationId: conv, userId: who, at: now.last_read_at as string });
          }
        }
      });
    },
  };
}
