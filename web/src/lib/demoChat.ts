import type { ChatApi, ChatEvent, Conversation, Message, SearchHit } from './types';
import { MAX_MESSAGE_LENGTH, normaliseBody } from './chatRules';

/**
 * Demo chat: everything in localStorage, live between your open tabs via
 * BroadcastChannel. Seeded with the conversations from the design.
 * Applies the same rules as the database (membership, author-only edits).
 */

interface Store {
  conversations: Conversation[];
  messages: Message[];
}

const KEY = 'parley.demo.chat.v1';
const ME = 'u-sn';

function seed(): Store {
  const day = new Date();
  day.setHours(0, 0, 0, 0);
  const at = (h: number, m: number, dayOffset = 0) => new Date(day.getTime() + dayOffset * 864e5 + (h * 60 + m) * 6e4).toISOString();
  const all = ['u-sn', 'u-ao', 'u-dm', 'u-lf', 'u-ka', 'u-pn'];
  const ch = (id: string, name: string, topic: string, memberIds = all, isPrivate = false, readAt = at(10, 45)): Conversation => ({
    id, kind: 'channel', name, topic, isPrivate, memberIds, pinnedMessageId: null,
    lastReadAt: Object.fromEntries(memberIds.map((u) => [u, readAt])),
  });
  const conversations: Conversation[] = [
    ch('c-general', 'general', 'Company-wide announcements and chat.'),
    { ...ch('c-launch', 'product-launch', 'Everything for the Q1 launch: assets, timelines and daily check-ins. Audio huddles every morning at 9:30.'), pinnedMessageId: 'm-pin' },
    ch('c-cs', 'client-success', 'Client questions, escalations and wins.'),
    ch('c-design', 'design-review', 'Design critiques. Private to the design group.', ['u-sn', 'u-ao', 'u-lf'], true),
    ch('c-finance', 'finance-ops', 'Budgets, invoices and pricing.', ['u-sn', 'u-dm'], true),
    { id: 'd-ao', kind: 'dm', name: '', topic: null, isPrivate: true, memberIds: ['u-sn', 'u-ao'], pinnedMessageId: null, lastReadAt: { 'u-sn': at(9, 0), 'u-ao': at(9, 13) } },
    { id: 'd-dm', kind: 'dm', name: '', topic: null, isPrivate: true, memberIds: ['u-sn', 'u-dm'], pinnedMessageId: null, lastReadAt: { 'u-sn': at(9, 31), 'u-dm': at(9, 31) } },
  ];
  // Scotty hasn't read #product-launch since 9am, so it shows unread like the design.
  conversations[1].lastReadAt[ME] = at(9, 0);

  const msg = (id: string, conversationId: string, authorId: string, body: string, createdAt: string, extra: Partial<Message> = {}): Message => ({
    id, conversationId, authorId, body, createdAt, parentId: null, editedAt: null, deletedAt: null, reactions: {}, ...extra,
  });
  const messages: Message[] = [
    msg('m-pin', 'c-launch', 'u-ao', 'Launch date confirmed for **March 18**. Review the checklist in the #product-launch files.', at(17, 2, -1)),
    msg('m1', 'c-launch', 'u-ao', 'Morning team! ☀️ The final launch deck is ready for review. Please drop comments before **noon**.', at(9, 12), {
      reactions: { '🔥': ['u-sn', 'u-dm', 'u-lf', 'u-ka'], '👍': ['u-dm', 'u-lf', 'u-ka', 'u-pn'], '🙌': ['u-pn', 'u-ka'] },
    }),
    msg('m2', 'c-launch', 'u-dm', 'Looks great @Amara. Left comments on slide 6 — the pricing table needs the new tiers.', at(9, 26)),
    msg('m2a', 'c-launch', 'u-ao', 'Thanks! Updating the tiers now.', at(9, 40), { parentId: 'm2' }),
    msg('m2b', 'c-launch', 'u-lf', 'I can restyle the table once the numbers are in.', at(9, 52), { parentId: 'm2' }),
    msg('m2c', 'c-launch', 'u-sn', 'Perfect, let’s review together at 3.', at(10, 28), { parentId: 'm2' }),
    msg('m3', 'c-launch', 'u-lf', 'Updated banner variants for the announcement 🎨 which one do we prefer?', at(10, 4)),
    msg('m4', 'c-launch', 'u-ka', 'Morning huddle notes are in the doc. Main blocker: the onboarding email copy.', at(10, 31)),
    msg('m5', 'c-launch', 'u-sn', 'I’ll share my screen at 3pm to walk everyone through the onboarding flow. 👀', at(10, 38)),
    msg('g1', 'c-general', 'u-ka', 'Welcome to Parley, everyone! 👋 This is our new home for chat and calls.', at(16, 0, -1), { reactions: { '🎉': ['u-ao', 'u-dm', 'u-lf', 'u-pn', 'u-sn'] } }),
    msg('g2', 'c-general', 'u-pn', 'Reminder: client town hall on Friday at 4pm.', at(8, 45)),
    msg('cs1', 'c-cs', 'u-pn', 'Northwind renewed for another year 🎉', at(15, 20, -1)),
    msg('dz1', 'c-design', 'u-lf', 'Banner variants v2 uploaded. Feedback welcome before Thursday.', at(9, 58)),
    msg('f1', 'c-finance', 'u-dm', 'Pricing tiers for 2027 are ready for review.', at(11, 0, -2)),
    msg('a1', 'd-ao', 'u-ao', 'Launch deck is ready for review 🔥', at(9, 12)),
    msg('a2', 'd-ao', 'u-ao', 'Can you check slides 4 to 9 before lunch?', at(9, 13)),
    msg('dm1', 'd-dm', 'u-sn', 'Thanks for the comments on slide 6!', at(9, 30)),
    msg('dm2', 'd-dm', 'u-dm', 'Any time. Ping me when the new tiers are in.', at(9, 31)),
  ];
  return { conversations, messages };
}

function load(): Store {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return JSON.parse(raw) as Store;
  } catch {
    /* fall through to seed */
  }
  const s = seed();
  save(s);
  return s;
}

function save(s: Store) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* storage full or blocked: keep working in memory */
  }
}

const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2));
const nowIso = () => new Date().toISOString();

export function createDemoChat(userId: string): ChatApi {
  const bc = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('parley-chat') : null;
  const listeners = new Set<(e: ChatEvent) => void>();
  let store = load();

  const isMember = (c: Conversation) => c.memberIds.includes(userId);
  const conv = (id: string) => {
    const c = store.conversations.find((x) => x.id === id);
    if (!c || !isMember(c)) throw new Error('You are not a member of this conversation.');
    return c;
  };
  const messageForWrite = (id: string) => {
    const m = store.messages.find((x) => x.id === id);
    if (!m) throw new Error('Message not found.');
    conv(m.conversationId);
    return m;
  };
  /** Deliver locally and to other tabs; each tab filters by membership. */
  const emit = (e: ChatEvent) => {
    save(store);
    listeners.forEach((l) => l(e));
    bc?.postMessage(e);
  };
  const visible = (e: ChatEvent) => {
    const cid = e.type === 'message' ? e.message.conversationId : e.type === 'conversation' ? e.conversation.id : e.conversationId;
    const c = (e.type === 'conversation' ? e.conversation : store.conversations.find((x) => x.id === cid));
    return !!c && c.memberIds.includes(userId);
  };
  if (bc) {
    bc.onmessage = (ev: MessageEvent<ChatEvent>) => {
      store = load(); // another tab saved first
      if (visible(ev.data)) listeners.forEach((l) => l(ev.data));
    };
  }

  return {
    async listConversations() {
      store = load();
      return store.conversations.filter(isMember);
    },
    async openDm(other) {
      store = load();
      let c = store.conversations.find((x) => x.kind === 'dm' && x.memberIds.length === 2 && x.memberIds.includes(userId) && x.memberIds.includes(other));
      if (!c) {
        c = { id: `d-${uid()}`, kind: 'dm', name: '', topic: null, isPrivate: true, memberIds: [userId, other], pinnedMessageId: null, lastReadAt: { [userId]: nowIso(), [other]: nowIso() } };
        store.conversations.push(c);
        emit({ type: 'conversation', conversation: c });
      }
      return c;
    },
    async listMessages(conversationId) {
      store = load();
      conv(conversationId);
      return store.messages.filter((m) => m.conversationId === conversationId).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    },
    async sendMessage(conversationId, body, parentId = null) {
      store = load();
      conv(conversationId);
      const text = normaliseBody(body);
      if (!text) throw new Error('Message is empty.');
      if (text.length > MAX_MESSAGE_LENGTH) throw new Error(`Messages can be up to ${MAX_MESSAGE_LENGTH} characters.`);
      if (parentId && !store.messages.some((m) => m.id === parentId && m.conversationId === conversationId)) throw new Error('Thread not found.');
      const m: Message = { id: uid(), conversationId, authorId: userId, parentId, body: text, createdAt: nowIso(), editedAt: null, deletedAt: null, reactions: {} };
      store.messages.push(m);
      const c = conv(conversationId);
      c.lastReadAt[userId] = m.createdAt;
      emit({ type: 'message', message: m });
      return m;
    },
    async editMessage(id, body) {
      store = load();
      const m = messageForWrite(id);
      if (m.authorId !== userId) throw new Error('You can only edit your own messages.');
      if (m.deletedAt) throw new Error('This message was deleted.');
      const text = normaliseBody(body);
      if (!text || text.length > MAX_MESSAGE_LENGTH) throw new Error('Message must be 1 to 4000 characters.');
      m.body = text;
      m.editedAt = nowIso();
      emit({ type: 'message', message: m });
    },
    async deleteMessage(id) {
      store = load();
      const m = messageForWrite(id);
      if (m.authorId !== userId) throw new Error('You can only delete your own messages.');
      m.body = '';
      m.deletedAt = nowIso();
      m.reactions = {};
      emit({ type: 'message', message: m });
    },
    async toggleReaction(id, emoji) {
      store = load();
      const m = messageForWrite(id);
      if (m.deletedAt) return;
      const list = m.reactions[emoji] ?? [];
      m.reactions[emoji] = list.includes(userId) ? list.filter((u) => u !== userId) : [...list, userId];
      if (m.reactions[emoji].length === 0) delete m.reactions[emoji];
      emit({ type: 'message', message: m });
    },
    async markRead(conversationId) {
      store = load();
      const c = conv(conversationId);
      const at = nowIso();
      c.lastReadAt[userId] = at;
      emit({ type: 'read', conversationId, userId, at });
    },
    sendTyping(conversationId) {
      const e: ChatEvent = { type: 'typing', conversationId, userId };
      bc?.postMessage(e); // only other tabs: you never see yourself typing
    },
    async search(query) {
      store = load();
      const q = query.trim().toLowerCase();
      if (!q) return [];
      const words = q.split(/\s+/);
      const mine = new Set(store.conversations.filter(isMember).map((c) => c.id));
      return store.messages
        .filter((m) => mine.has(m.conversationId) && !m.deletedAt && words.every((w) => m.body.toLowerCase().includes(w)))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, 50)
        .map<SearchHit>((message) => ({ message, conversationId: message.conversationId }));
    },
    subscribe(onEvent) {
      listeners.add(onEvent);
      return () => listeners.delete(onEvent);
    },
  };
}
