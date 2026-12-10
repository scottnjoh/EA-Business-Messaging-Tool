import type { SupabaseClient } from '@supabase/supabase-js';
import { MAX_MESSAGE_LENGTH, normaliseBody } from './chatRules';
import type { ChatApi, ChatEvent, Conversation, Message } from './types';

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
}

interface ConversationRow {
  id: string;
  kind: 'channel' | 'dm';
  name: string;
  topic: string | null;
  is_private: boolean;
  pinned_message_id: string | null;
  conversation_members: { user_id: string; last_read_at: string }[];
}

const MESSAGE_SELECT = 'id,conversation_id,author_id,parent_id,body,created_at,edited_at,deleted_at,reactions(emoji,user_id)';
const CONVERSATION_SELECT = 'id,kind,name,topic,is_private,pinned_message_id,conversation_members(user_id,last_read_at)';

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
});

function check<T>(res: { data: T | null; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data as T;
}

export function createSupabaseChat(sb: SupabaseClient, userId: string): ChatApi {
  const getMessage = async (id: string) => toMessage(check(await sb.from('messages').select(MESSAGE_SELECT).eq('id', id).single<MessageRow>()));
  const getConversation = async (id: string) =>
    toConversation(check(await sb.from('conversations').select(CONVERSATION_SELECT).eq('id', id).single<ConversationRow>()));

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

  return {
    async listConversations() {
      // RLS also returns public channels you haven't joined; keep only yours.
      const rows = check(await sb.from('conversations').select(CONVERSATION_SELECT).returns<ConversationRow[]>());
      return rows.map(toConversation).filter((c) => c.memberIds.includes(userId));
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
    async sendMessage(conversationId, body, parentId = null) {
      const text = normaliseBody(body);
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
    subscribe(onEvent) {
      typingListeners.add(onEvent);
      // Row changes arrive only for rows RLS lets you read. We re-read the affected
      // message or conversation so the event always carries the full, current state.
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
          const r = p.new as { conversation_id: string; user_id: string; last_read_at: string };
          onEvent({ type: 'read', conversationId: r.conversation_id, userId: r.user_id, at: r.last_read_at });
        })
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'conversation_members' }, (p) => {
          const r = p.new as { conversation_id: string };
          void getConversation(r.conversation_id).then((conversation) => onEvent({ type: 'conversation', conversation }), () => {});
        })
        .subscribe();
      return () => {
        typingListeners.delete(onEvent);
        void sb.removeChannel(ch);
      };
    },
  };
}
