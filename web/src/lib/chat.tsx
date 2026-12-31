import { shareablePhoto } from './photos';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { backend } from './backend';
import { useAuth } from './auth';
import type { ChatApi, Conversation, ConversationSettings, FileMeta, MemberRole, Message, NewGroup, PublicConversation, SearchHit } from './types';

/** How long a "typing" signal shows after the last keystroke. */
const TYPING_TTL_MS = 4000;
/** Minimum gap between typing signals we send. */
const TYPING_SEND_EVERY_MS = 1500;

interface ChatState {
  ready: boolean;
  conversations: Conversation[];
  messages: Record<string, Message[]>;
  /** conversationId -> userIds typing right now */
  typing: Record<string, string[]>;
  activeId: string | null;
  threadId: string | null;
  /** Message to scroll to and highlight (from search). */
  focusMessageId: string | null;
  open(conversationId: string | null, focusMessageId?: string | null): void;
  openDm(userId: string): Promise<void>;
  openThread(messageId: string | null): void;
  /** Post to the open conversation, or to conversationId if given. */
  send(body: string, parentId?: string | null, fileIds?: string[], conversationId?: string): Promise<void>;
  // Files (module 4). Uploads go to the open conversation unless one is given.
  uploadFile(file: File, onProgress?: (f: number) => void, conversationId?: string): Promise<FileMeta>;
  fileUrl(fileId: string, inline: boolean): Promise<string>;
  listFiles(): Promise<FileMeta[]>;
  storageUsed(): Promise<number>;
  edit(messageId: string, body: string): Promise<void>;
  remove(messageId: string): Promise<void>;
  /** Delete a shared file (whoever shared it, or an admin). */
  removeFile(fileId: string): Promise<void>;
  react(messageId: string, emoji: string): Promise<void>;
  notifyTyping(): void;
  search(q: string): Promise<SearchHit[]>;
  error: string | null;
  clearError(): void;
  // Groups and channels (module 3). Each returns true on success; errors show in the toast.
  /** Returns the new conversation's id, or null if it failed. */
  createGroup(g: NewGroup): Promise<string | null>;
  createChannel(name: string, isPrivate: boolean, description?: string): Promise<string | null>;
  browse(): Promise<PublicConversation[]>;
  join(conversationId: string): Promise<boolean>;
  leave(conversationId: string): Promise<boolean>;
  addMembers(conversationId: string, userIds: string[]): Promise<boolean>;
  removeMember(conversationId: string, userId: string): Promise<boolean>;
  setRole(conversationId: string, userId: string, role: MemberRole): Promise<boolean>;
  updateConversation(conversationId: string, s: ConversationSettings): Promise<boolean>;
  setMuted(conversationId: string, muted: boolean): Promise<boolean>;
}

const Ctx = createContext<ChatState | null>(null);

export function ChatProvider({ children }: { children: ReactNode }) {
  const { session, workspace } = useAuth();
  const wsId = workspace?.id ?? null;
  const api = useMemo<ChatApi | null>(() => (session && wsId ? backend.chat(session.userId, wsId) : null), [session, wsId]);
  const me = session?.userId ?? '';

  const [ready, setReady] = useState(false);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [messages, setMessages] = useState<Record<string, Message[]>>({});
  const [typingRaw, setTypingRaw] = useState<Record<string, Record<string, number>>>({});
  const [activeId, setActiveId] = useState<string | null>(null);
  const [threadId, setThreadId] = useState<string | null>(null);
  const [focusMessageId, setFocusMessageId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const lastTypingSent = useRef(0);
  /** Conversation ids we have loaded (kept in a ref so event handlers see the latest). */
  const knownIds = useRef(new Set<string>());
  const activeRef = useRef(activeId);
  activeRef.current = activeId;

  const fail = (e: unknown) => setError(e instanceof Error ? e.message : 'Something went wrong.');

  /** Add or replace a conversation; load its messages the first time we see it. */
  const putConversation = useCallback(
    (c: Conversation) => {
      const isNew = !knownIds.current.has(c.id);
      knownIds.current.add(c.id);
      setConversations((cs) => (cs.some((x) => x.id === c.id) ? cs.map((x) => (x.id === c.id ? c : x)) : [...cs, c]));
      if (isNew && api) void api.listMessages(c.id).then((list) => setMessages((all) => ({ ...all, [c.id]: list })), () => {});
    },
    [api],
  );

  /** Forget a conversation you left or were removed from. */
  const dropConversation = useCallback((id: string) => {
    knownIds.current.delete(id);
    setConversations((cs) => cs.filter((c) => c.id !== id));
    setMessages((all) => {
      const next = { ...all };
      delete next[id];
      return next;
    });
    if (activeRef.current === id) {
      setActiveId(null);
      setThreadId(null);
    }
  }, []);

  /** Upsert a message into state. */
  const putMessage = useCallback((m: Message) => {
    setMessages((all) => {
      const list = all[m.conversationId] ?? [];
      const i = list.findIndex((x) => x.id === m.id);
      const next = i >= 0 ? list.map((x) => (x.id === m.id ? m : x)) : [...list, m].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      return { ...all, [m.conversationId]: next };
    });
  }, []);

  const setRead = useCallback((conversationId: string, userId: string, at: string) => {
    setConversations((cs) => cs.map((c) => (c.id === conversationId && (c.lastReadAt[userId] ?? '') < at ? { ...c, lastReadAt: { ...c.lastReadAt, [userId]: at } } : c)));
  }, []);

  // Initial load: conversations and their messages (fine for a small team).
  useEffect(() => {
    if (!api) {
      setReady(false);
      setConversations([]);
      setMessages({});
      setActiveId(null);
      return;
    }
    let live = true;
    void (async () => {
      try {
        const cs = await api.listConversations();
        const lists = await Promise.all(cs.map((c) => api.listMessages(c.id)));
        if (!live) return;
        knownIds.current = new Set(cs.map((c) => c.id));
        setConversations(cs);
        setMessages(Object.fromEntries(cs.map((c, i) => [c.id, lists[i]])));
        setReady(true);
      } catch (e) {
        fail(e);
      }
    })();
    return () => {
      live = false;
    };
  }, [api]);

  // Live updates.
  useEffect(() => {
    if (!api) return;
    return api.subscribe((e) => {
      if (e.type === 'message') {
        putMessage(e.message);
        if (e.message.authorId !== me) {
          // Their message ends their typing indicator.
          setTypingRaw((t) => {
            const c = { ...(t[e.message.conversationId] ?? {}) };
            delete c[e.message.authorId];
            return { ...t, [e.message.conversationId]: c };
          });
        }
      } else if (e.type === 'read') {
        setRead(e.conversationId, e.userId, e.at);
      } else if (e.type === 'conversation') {
        putConversation(e.conversation);
      } else if (e.type === 'removed') {
        dropConversation(e.conversationId);
      } else if (e.type === 'typing' && e.userId !== me) {
        setTypingRaw((t) => ({ ...t, [e.conversationId]: { ...(t[e.conversationId] ?? {}), [e.userId]: Date.now() + TYPING_TTL_MS } }));
      }
    });
  }, [api, me, putMessage, setRead, putConversation, dropConversation]);

  // Expire typing indicators.
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);
  const typing = useMemo(() => {
    const out: Record<string, string[]> = {};
    for (const [cid, users] of Object.entries(typingRaw)) out[cid] = Object.entries(users).filter(([, exp]) => exp > now).map(([u]) => u);
    return out;
  }, [typingRaw, now]);

  // Read receipts: mark the open conversation read when new messages arrive and the window is visible.
  const activeMessages = activeId ? messages[activeId] : undefined;
  useEffect(() => {
    if (!api || !activeId || document.visibilityState !== 'visible') return;
    const c = conversations.find((x) => x.id === activeId);
    const last = activeMessages?.[activeMessages.length - 1];
    if (!c || !last || (c.lastReadAt[me] ?? '') >= last.createdAt) return;
    // If this device's clock is behind the server's, the newest message can look like it's from
    // the future: mark read up to that message, or this would run again on every update.
    const now = new Date().toISOString();
    const at = now > last.createdAt ? now : last.createdAt;
    setRead(activeId, me, at);
    api.markRead(activeId).catch(() => {});
  }, [api, activeId, activeMessages, conversations, me, setRead]);

  const value: ChatState = {
    ready,
    conversations,
    messages,
    typing,
    activeId,
    threadId,
    focusMessageId,
    error,
    clearError: () => setError(null),
    open(id, focus = null) {
      setActiveId(id);
      setThreadId(null);
      setFocusMessageId(focus);
    },
    async openDm(userId) {
      if (!api) return;
      try {
        const c = await api.openDm(userId);
        knownIds.current.add(c.id);
        setConversations((cs) => (cs.some((x) => x.id === c.id) ? cs : [...cs, c]));
        if (!messages[c.id]) setMessages({ ...messages, [c.id]: await api.listMessages(c.id) });
        value.open(c.id);
      } catch (e) {
        fail(e);
      }
    },
    openThread(id) {
      setThreadId(id);
    },
    async send(body, parentId = null, fileIds = [], conversationId) {
      const cid = conversationId ?? activeRef.current;
      if (!api || !cid) return;
      try {
        putMessage(await api.sendMessage(cid, body, parentId, fileIds));
        lastTypingSent.current = 0;
      } catch (e) {
        fail(e);
        throw e;
      }
    },
    async uploadFile(file, onProgress, conversationId) {
      const cid = conversationId ?? activeRef.current;
      if (!api || !cid) throw new Error('Open a conversation first.');
      return api.uploadFile(cid, await shareablePhoto(file), onProgress);
    },
    async fileUrl(id, inline) {
      if (!api) throw new Error('Not signed in.');
      return api.fileUrl(id, inline);
    },
    async listFiles() {
      if (!api) return [];
      try {
        return await api.listFiles();
      } catch (e) {
        fail(e);
        return [];
      }
    },
    async storageUsed() {
      return api ? api.storageUsed().catch(() => 0) : 0;
    },
    async edit(id, body) {
      if (api) await api.editMessage(id, body).catch(fail);
    },
    async remove(id) {
      if (api) await api.deleteMessage(id).catch(fail);
    },
    async removeFile(id) {
      if (!api) return;
      try {
        const m = await api.deleteFile(id);
        if (m) putMessage(m);
      } catch (e) {
        fail(e);
        throw e;
      }
    },
    async react(id, emoji) {
      if (api) await api.toggleReaction(id, emoji).catch(fail);
    },
    notifyTyping() {
      if (!api || !activeRef.current) return;
      const t = Date.now();
      if (t - lastTypingSent.current < TYPING_SEND_EVERY_MS) return;
      lastTypingSent.current = t;
      api.sendTyping(activeRef.current);
    },
    async search(q) {
      if (!api) return [];
      try {
        return await api.search(q);
      } catch (e) {
        fail(e);
        return [];
      }
    },
    async createGroup(g) {
      let id: string | null = null;
      await attempt(async (a) => {
        const c = await a.createGroup(g);
        putConversation(c);
        value.open((id = c.id));
      });
      return id;
    },
    async createChannel(name, isPrivate, description) {
      let id: string | null = null;
      await attempt(async (a) => {
        const c = await a.createChannel(name, isPrivate, description);
        putConversation(c);
        value.open((id = c.id));
      });
      return id;
    },
    async browse() {
      if (!api) return [];
      try {
        return await api.browse();
      } catch (e) {
        fail(e);
        return [];
      }
    },
    async join(id) {
      return attempt(async (a) => {
        putConversation(await a.join(id));
        value.open(id);
      });
    },
    async leave(id) {
      return attempt(async (a) => {
        await a.leave(id);
        dropConversation(id);
      });
    },
    addMembers: (id, users) => attempt((a) => a.addMembers(id, users)),
    removeMember: (id, user) => attempt((a) => a.removeMember(id, user)),
    setRole: (id, user, role) => attempt((a) => a.setRole(id, user, role)),
    updateConversation: (id, st) => attempt((a) => a.updateConversation(id, st)),
    setMuted: (id, muted) => attempt((a) => a.setMuted(id, muted)),
  };

  /** Run a change; show any error and report whether it worked. */
  async function attempt(fn: (a: ChatApi) => Promise<unknown>): Promise<boolean> {
    if (!api) return false;
    try {
      await fn(api);
      return true;
    } catch (e) {
      fail(e);
      return false;
    }
  }

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useChat(): ChatState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useChat must be used inside <ChatProvider>');
  return v;
}
