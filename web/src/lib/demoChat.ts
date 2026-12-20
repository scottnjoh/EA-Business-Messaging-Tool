import type { ChatApi, ChatEvent, Conversation, FileMeta, Message, PublicConversation, SearchHit } from './types';
import { MAX_FILES_PER_MESSAGE, fileProblem } from './files';
import { blobFor, putBlob } from './demoFiles';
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

const KEY = 'parley.demo.chat.v3';

/** Fills in fields added after a conversation was created (defaults match the database). */
function withDefaults(c: Partial<Conversation> & Pick<Conversation, 'id' | 'kind' | 'memberIds'>): Conversation {
  return {
    workspaceId: DEMO_WORKSPACE_ID, name: '', topic: null, isPrivate: false, lastReadAt: {}, pinnedMessageId: null, roles: {}, mutedBy: [],
    allowCalls: true, allowScreenShare: true, allowFiles: true, posting: 'everyone', ...c,
  } as Conversation;
}
const ME = 'u-sn';
/** The demo's first workspace; everything seeded lives in it. */
export const DEMO_WORKSPACE_ID = 'w-acme';

/** Who is in the chat's workspace, and is the signed-in person one of its admins? */
export interface DemoWorkspaceAccess {
  isAdmin(): boolean;
  memberIds(): string[];
}

function seed(): Store {
  const day = new Date();
  day.setHours(0, 0, 0, 0);
  const at = (h: number, m: number, dayOffset = 0) => new Date(day.getTime() + dayOffset * 864e5 + (h * 60 + m) * 6e4).toISOString();
  const all = ['u-sn', 'u-ao', 'u-dm', 'u-lf', 'u-ka', 'u-pn'];
  const ch = (id: string, name: string, topic: string, memberIds = all, isPrivate = false, readAt = at(10, 45), kind: Conversation['kind'] = 'channel', admin = 'u-sn'): Conversation =>
    withDefaults({
      id, kind, name, topic, isPrivate, memberIds,
      lastReadAt: Object.fromEntries(memberIds.map((u) => [u, readAt])),
      roles: Object.fromEntries(memberIds.map((u) => [u, u === admin ? 'admin' : 'member'])),
    });
  const conversations: Conversation[] = [
    ch('c-general', 'general', 'Company-wide announcements and chat.'),
    { ...ch('c-launch', 'product-launch', 'Everything for the Q1 launch: assets, timelines and daily check-ins. Audio huddles every morning at 9:30.'), pinnedMessageId: 'm-pin' },
    ch('c-cs', 'client-success', 'Client questions, escalations and wins.'),
    ch('c-design', 'design-review', 'Design critiques. Private to the design group.', ['u-sn', 'u-ao', 'u-lf'], true),
    ch('c-finance', 'finance-ops', 'Budgets, invoices and pricing.', ['u-sn', 'u-dm'], true),
    withDefaults({ id: 'd-ao', kind: 'dm', isPrivate: true, memberIds: ['u-sn', 'u-ao'], lastReadAt: { 'u-sn': at(9, 0), 'u-ao': at(9, 13) } }),
    withDefaults({ id: 'd-dm', kind: 'dm', isPrivate: true, memberIds: ['u-sn', 'u-dm'], lastReadAt: { 'u-sn': at(9, 31), 'u-dm': at(9, 31) } }),
    // Groups, as in the design's sidebar. Brand Studio is public and Scotty isn't in it, so it shows in Browse.
    ch('g-lead', 'Leadership Circle', 'Weekly priorities for the leadership team.', ['u-sn', 'u-dm', 'u-ka'], true, at(10, 45), 'group'),
    ch('g-q1', 'Q1 Launch Squad', 'The core launch team.', ['u-sn', 'u-ao', 'u-dm', 'u-lf', 'u-ka'], true, at(9, 0), 'group', 'u-ao'),
    ch('g-brand', 'Brand Studio', 'Logos, colours and brand questions. Everyone welcome.', ['u-lf', 'u-ao'], false, at(10, 45), 'group', 'u-lf'),
  ];
  // Scotty hasn't read #product-launch since 9am, so it shows unread like the design.
  conversations[1].lastReadAt[ME] = at(9, 0);

  const msg = (id: string, conversationId: string, authorId: string, body: string, createdAt: string, extra: Partial<Message> = {}): Message => ({
    id, conversationId, authorId, body, createdAt, parentId: null, editedAt: null, deletedAt: null, reactions: {}, files: [], ...extra,
  });
  // Sample files from the design (their bytes are made up when opened; see demoFiles.ts).
  const file = (id: string, messageId: string, conversationId: string, uploaderId: string, name: string, mime: string, size: number, createdAt: string): FileMeta => ({
    id, messageId, conversationId, uploaderId, name, mime, size, createdAt,
  });
  const messages: Message[] = [
    msg('m-pin', 'c-launch', 'u-ao', 'Launch date confirmed for **March 18**. Review the checklist in the #product-launch files.', at(17, 2, -1)),
    msg('m1', 'c-launch', 'u-ao', 'Morning team! ☀️ The final launch deck is ready for review. Please drop comments before **noon**.', at(9, 12), {
      files: [file('f-deck', 'm1', 'c-launch', 'u-ao', 'Q1-Launch-Deck-v4.pdf', 'application/pdf', 4_404_019, at(9, 12))],
      reactions: { '🔥': ['u-sn', 'u-dm', 'u-lf', 'u-ka'], '👍': ['u-dm', 'u-lf', 'u-ka', 'u-pn'], '🙌': ['u-pn', 'u-ka'] },
    }),
    msg('m2', 'c-launch', 'u-dm', 'Looks great @Amara. Left comments on slide 6 — the pricing table needs the new tiers.', at(9, 26)),
    msg('m2a', 'c-launch', 'u-ao', 'Thanks! Updating the tiers now.', at(9, 40), { parentId: 'm2' }),
    msg('m2b', 'c-launch', 'u-lf', 'I can restyle the table once the numbers are in.', at(9, 52), { parentId: 'm2' }),
    msg('m2c', 'c-launch', 'u-sn', 'Perfect, let’s review together at 3.', at(10, 28), { parentId: 'm2' }),
    msg('m3', 'c-launch', 'u-lf', 'Updated banner variants for the announcement 🎨 which one do we prefer?', at(10, 4), {
      files: [file('f-banner', 'm3', 'c-launch', 'u-lf', 'Banner-Variants.png', 'image/png', 1_240_000, at(10, 4))],
    }),
    msg('m4', 'c-launch', 'u-ka', 'Morning huddle notes are in the doc. Main blocker: the onboarding email copy.', at(10, 31)),
    msg('m5', 'c-launch', 'u-sn', 'I’ll share my screen at 3pm to walk everyone through the onboarding flow. 👀', at(10, 38)),
    msg('g1', 'c-general', 'u-ka', 'Welcome to EA Meet, everyone! 👋 This is our new home for chat and calls.', at(16, 0, -1), { reactions: { '🎉': ['u-ao', 'u-dm', 'u-lf', 'u-pn', 'u-sn'] } }),
    msg('g2', 'c-general', 'u-pn', 'Reminder: client town hall on Friday at 4pm.', at(8, 45)),
    msg('cs1', 'c-cs', 'u-pn', 'Northwind renewed for another year 🎉', at(15, 20, -1)),
    msg('cs2', 'c-cs', 'u-ka', 'Interview recording from this morning.', at(11, 5, -1), {
      files: [file('f-mp3', 'cs2', 'c-cs', 'u-ka', 'Customer-Interview-07.mp3', 'audio/mpeg', 24_100_000, at(11, 5, -1))],
    }),
    msg('dz1', 'c-design', 'u-lf', 'Banner variants v2 uploaded. Feedback welcome before Thursday.', at(9, 58)),
    msg('f1', 'c-finance', 'u-dm', 'Pricing tiers for 2027 are ready for review.', at(11, 0, -2), {
      files: [file('f-xls', 'f1', 'c-finance', 'u-dm', 'Pricing-Tiers-2027.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 880_640, at(11, 0, -2))],
    }),
    msg('a1', 'd-ao', 'u-ao', 'Launch deck is ready for review 🔥', at(9, 12)),
    msg('a2', 'd-ao', 'u-ao', 'Can you check slides 4 to 9 before lunch?', at(9, 13)),
    msg('dm1', 'd-dm', 'u-sn', 'Thanks for the comments on slide 6!', at(9, 30)),
    msg('dm2', 'd-dm', 'u-dm', 'Any time. Ping me when the new tiers are in.', at(9, 31)),
    msg('q1', 'g-q1', 'u-pn', 'Can someone add me to this group? 🙂', at(9, 5)),
    msg('q2', 'g-q1', 'u-ao', 'Final deck is up — comments before noon please 🙏', at(9, 12)),
    msg('l1', 'g-lead', 'u-ka', 'Agenda for Monday: hiring plan and Q1 budget.', at(16, 30, -1)),
    msg('b1', 'g-brand', 'u-lf', 'New logo lockups are in the brand folder ✨', at(14, 10, -1)),
  ];
  return { conversations, messages };
}

function load(): Store {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const st = JSON.parse(raw) as Store;
      st.conversations = st.conversations.map(withDefaults);
      st.messages = st.messages.map((m) => ({ ...m, files: m.files ?? [] }));
      return st;
    }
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

/** The seeded workspace's people; isAdmin says whether you're one of its admins. */
export const seedAccess = (isAdmin: () => boolean = () => false): DemoWorkspaceAccess => ({
  isAdmin,
  memberIds: () => ['u-sn', 'u-ao', 'u-dm', 'u-lf', 'u-ka', 'u-pn'],
});

/**
 * workspaceId limits everything to one workspace; null sees all of yours (used by calls
 * and meetings, which work across workspaces).
 */
export function createDemoChat(
  userId: string,
  workspaceId: string | null = DEMO_WORKSPACE_ID,
  access: DemoWorkspaceAccess = seedAccess(),
): ChatApi {
  const isWorkspaceAdmin = access.isAdmin;
  const inWs = (c: Conversation) => workspaceId === null || c.workspaceId === workspaceId;
  const bc = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('parley-chat') : null;
  const listeners = new Set<(e: ChatEvent) => void>();
  let store = load();
  /** Your uploads that haven't been sent yet (like 'pending' rows in the database). */
  const pending = new Map<string, FileMeta>();

  const isMember = (c: Conversation) => c.memberIds.includes(userId) && inWs(c);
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
    // Don't hand this tab a conversation you're no longer in (after leaving or being removed).
    if (visible(e)) listeners.forEach((l) => l(e));
    bc?.postMessage(e);
  };
  const visible = (e: ChatEvent) => {
    const cid = e.type === 'message' ? e.message.conversationId : e.type === 'conversation' ? e.conversation.id : e.conversationId;
    const c = (e.type === 'conversation' ? e.conversation : store.conversations.find((x) => x.id === cid));
    return !!c && c.memberIds.includes(userId) && inWs(c);
  };
  if (bc) {
    bc.onmessage = (ev: MessageEvent<ChatEvent>) => {
      const before = store;
      store = load(); // another tab saved first
      const e = ev.data;
      if (e.type === 'conversation' && !inWs(e.conversation)) return;
      if (e.type === 'conversation' && !e.conversation.memberIds.includes(userId)) {
        // You were removed (or it was deleted): tell the UI if you were in it.
        if (before.conversations.some((c) => c.id === e.conversation.id && c.memberIds.includes(userId))) {
          listeners.forEach((l) => l({ type: 'removed', conversationId: e.conversation.id }));
        }
        return;
      }
      if (visible(e)) listeners.forEach((l) => l(e));
    };
  }
  const isAdminOf = (c: Conversation) => c.kind !== 'dm' && (c.roles[userId] === 'admin' || isWorkspaceAdmin());
  const requireAdmin = (id: string) => {
    const c = store.conversations.find((x) => x.id === id);
    if (!c || !isAdminOf(c)) throw new Error('Only admins can do that.');
    return c;
  };
  const changed = (c: Conversation) => emit({ type: 'conversation', conversation: c });
  /** Files in conversations you're in. */
  const allFiles = () => {
    const mine = new Set(store.conversations.filter(isMember).map((c) => c.id));
    return store.messages.filter((m) => mine.has(m.conversationId) && !m.deletedAt).flatMap((m) => m.files);
  };

  return {
    async listConversations() {
      store = load();
      return store.conversations.filter(isMember);
    },
    async openDm(other) {
      store = load();
      let c = store.conversations.find((x) => x.kind === 'dm' && inWs(x) && x.memberIds.length === 2 && x.memberIds.includes(userId) && x.memberIds.includes(other));
      if (!c) {
        c = withDefaults({ id: `d-${uid()}`, workspaceId: workspaceId ?? DEMO_WORKSPACE_ID, kind: 'dm', isPrivate: true, memberIds: [userId, other], lastReadAt: { [userId]: nowIso(), [other]: nowIso() } });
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
    async sendMessage(conversationId, body, parentId = null, fileIds = []) {
      store = load();
      conv(conversationId);
      const text = normaliseBody(body);
      if (fileIds.length > MAX_FILES_PER_MESSAGE) throw new Error(`Up to ${MAX_FILES_PER_MESSAGE} files per message.`);
      const files = fileIds.map((id) => pending.get(id));
      if (files.some((f) => !f || f.conversationId !== conversationId)) throw new Error('Some files are not ready.');
      if (!text && !files.length) throw new Error('Message is empty.');
      if (text.length > MAX_MESSAGE_LENGTH) throw new Error(`Messages can be up to ${MAX_MESSAGE_LENGTH} characters.`);
      if (parentId && !store.messages.some((m) => m.id === parentId && m.conversationId === conversationId)) throw new Error('Thread not found.');
      const target = conv(conversationId);
      if (!parentId && target.posting === 'admins' && !isAdminOf(target)) throw new Error('Only admins can post here.');
      const id = uid();
      const m: Message = {
        id, conversationId, authorId: userId, parentId, body: text, createdAt: nowIso(), editedAt: null, deletedAt: null, reactions: {},
        files: (files as FileMeta[]).map((f) => ({ ...f, messageId: id })),
      };
      fileIds.forEach((f) => pending.delete(f));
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
      if (m.authorId !== userId && !isAdminOf(conv(m.conversationId))) throw new Error('You can only delete your own messages.');
      m.body = '';
      m.deletedAt = nowIso();
      m.reactions = {};
      m.files = [];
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
    async uploadFile(conversationId, file, onProgress) {
      store = load();
      const c = conv(conversationId);
      if (!c.allowFiles) throw new Error('File sharing is turned off here.');
      const problem = fileProblem(file);
      if (problem) throw new Error(problem);
      const meta: FileMeta = {
        id: `f-${uid()}`, conversationId, messageId: null, uploaderId: userId, name: file.name.slice(0, 200),
        mime: file.type || 'application/octet-stream', size: file.size, createdAt: nowIso(),
      };
      // A short pretend upload so the progress bar shows.
      for (const p of [0.25, 0.6, 0.9]) {
        onProgress?.(p);
        await new Promise((r) => setTimeout(r, 60));
      }
      await putBlob(meta.id, file);
      onProgress?.(1);
      pending.set(meta.id, meta);
      return meta;
    },
    async fileUrl(fileId, inline) {
      store = load();
      const f = pending.get(fileId) ?? allFiles().find((x) => x.id === fileId);
      if (!f) throw new Error('File not found.');
      const blob = await blobFor(f);
      return URL.createObjectURL(inline ? blob : new Blob([blob], { type: 'application/octet-stream' }));
    },
    async deleteFile(fileId) {
      store = load();
      const m = store.messages.find((x) => !x.deletedAt && x.files.some((f) => f.id === fileId));
      if (!m) throw new Error('File not found.');
      const f = m.files.find((x) => x.id === fileId)!;
      if (f.uploaderId !== userId && !isAdminOf(conv(m.conversationId))) throw new Error('Only the person who shared it or an admin can delete this file.');
      m.files = m.files.filter((x) => x.id !== fileId);
      emit({ type: 'message', message: m });
      return m;
    },
    async listFiles() {
      store = load();
      return allFiles().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },
    async storageUsed() {
      store = load();
      const here = new Set(store.conversations.filter(inWs).map((c) => c.id));
      return store.messages.reduce((n, m) => n + (m.deletedAt || !here.has(m.conversationId) ? 0 : m.files.reduce((k, f) => k + f.size, 0)), 0);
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
    async createGroup(g) {
      store = load();
      const name = g.name.trim();
      if (!name || name.length > 40) throw new Error('Group names are 1 to 40 characters.');
      const inHere = new Set(access.memberIds());
      const members = [userId, ...g.memberIds.filter((u) => u !== userId && (workspaceId === null || inHere.has(u)))];
      const c = withDefaults({
        id: `g-${uid()}`, workspaceId: workspaceId ?? DEMO_WORKSPACE_ID, kind: 'group', name, topic: g.description?.trim() || null, isPrivate: g.isPrivate, memberIds: members,
        lastReadAt: Object.fromEntries(members.map((u) => [u, nowIso()])),
        roles: Object.fromEntries(members.map((u) => [u, u === userId ? 'admin' : 'member'])),
        allowCalls: g.allowCalls, allowScreenShare: g.allowScreenShare, allowFiles: g.allowFiles,
      });
      store.conversations.push(c);
      changed(c);
      return c;
    },
    async createChannel(name, isPrivate, description) {
      store = load();
      if (!isWorkspaceAdmin()) throw new Error('Only workspace admins can create channels.');
      const n = name.trim().toLowerCase();
      if (!/^[a-z0-9][a-z0-9_-]{0,79}$/.test(n)) throw new Error('Use lower-case letters, numbers and dashes, like product-launch.');
      if (store.conversations.some((c) => c.kind === 'channel' && inWs(c) && c.name === n)) throw new Error('A channel with that name already exists.');
      const everyone = isPrivate ? [userId] : [...new Set([userId, ...access.memberIds()])];
      const c = withDefaults({
        id: `c-${uid()}`, workspaceId: workspaceId ?? DEMO_WORKSPACE_ID, kind: 'channel', name: n, topic: description?.trim() || null, isPrivate, memberIds: everyone,
        lastReadAt: Object.fromEntries(everyone.map((u) => [u, nowIso()])),
        roles: { [userId]: 'admin' },
      });
      store.conversations.push(c);
      changed(c);
      return c;
    },
    async browse() {
      store = load();
      return store.conversations
        .filter((c) => c.kind !== 'dm' && inWs(c) && !c.isPrivate && !c.memberIds.includes(userId))
        .map<PublicConversation>((c) => ({ conversation: c, memberCount: c.memberIds.length }));
    },
    async join(id) {
      store = load();
      const c = store.conversations.find((x) => x.id === id);
      if (!c || c.kind === 'dm' || c.isPrivate || !inWs(c)) throw new Error('You can only join public channels and groups.');
      if (!c.memberIds.includes(userId)) {
        c.memberIds.push(userId);
        c.roles[userId] = 'member';
        c.lastReadAt[userId] = '';
        changed(c);
      }
      return c;
    },
    async leave(id) {
      store = load();
      const c = conv(id);
      if (c.kind === 'dm') throw new Error('You can’t leave a direct message.');
      if (c.kind === 'channel' && c.name === 'general') throw new Error('Everyone stays in #general.');
      c.memberIds = c.memberIds.filter((u) => u !== userId);
      delete c.roles[userId];
      if (!Object.values(c.roles).includes('admin') && c.memberIds.length) c.roles[c.memberIds[0]] = 'admin';
      if (c.kind === 'group' && c.memberIds.length === 0) store.conversations = store.conversations.filter((x) => x.id !== id);
      changed(c);
      listeners.forEach((l) => l({ type: 'removed', conversationId: id }));
    },
    async addMembers(id, userIds) {
      store = load();
      const c = requireAdmin(id);
      for (const u of userIds) if (!c.memberIds.includes(u)) {
        c.memberIds.push(u);
        c.roles[u] = 'member';
      }
      changed(c);
    },
    async removeMember(id, member) {
      store = load();
      const c = requireAdmin(id);
      if (member === userId) throw new Error('Use Leave to remove yourself.');
      if (c.kind === 'channel' && c.name === 'general') throw new Error('Everyone stays in #general.');
      c.memberIds = c.memberIds.filter((u) => u !== member);
      delete c.roles[member];
      changed(c);
    },
    async setRole(id, member, role) {
      store = load();
      const c = requireAdmin(id);
      if (!c.memberIds.includes(member)) throw new Error('That person isn’t a member.');
      if (role === 'member' && c.roles[member] === 'admin' && Object.values(c.roles).filter((r) => r === 'admin').length <= 1) {
        throw new Error('A group needs at least one admin.');
      }
      c.roles[member] = role;
      changed(c);
    },
    async updateConversation(id, st) {
      store = load();
      const c = requireAdmin(id);
      if (st.name !== undefined) {
        const n = c.kind === 'channel' ? st.name.trim().toLowerCase() : st.name.trim();
        if (!n || (c.kind === 'group' && n.length > 40) || (c.kind === 'channel' && !/^[a-z0-9][a-z0-9_-]{0,79}$/.test(n))) throw new Error('That name isn’t allowed.');
        c.name = n;
      }
      if (st.topic !== undefined) c.topic = st.topic?.trim() || null;
      if (st.isPrivate !== undefined && !(c.kind === 'channel' && c.name === 'general')) c.isPrivate = st.isPrivate;
      if (st.allowCalls !== undefined) c.allowCalls = st.allowCalls;
      if (st.allowScreenShare !== undefined) c.allowScreenShare = st.allowScreenShare;
      if (st.allowFiles !== undefined) c.allowFiles = st.allowFiles;
      if (st.posting !== undefined) c.posting = st.posting;
      changed(c);
    },
    async setMuted(id, muted) {
      store = load();
      const c = conv(id);
      c.mutedBy = muted ? [...new Set([...c.mutedBy, userId])] : c.mutedBy.filter((u) => u !== userId);
      changed(c);
    },
    subscribe(onEvent) {
      listeners.add(onEvent);
      return () => listeners.delete(onEvent);
    },
  };
}
