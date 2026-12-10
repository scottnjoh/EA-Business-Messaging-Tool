import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { backend } from './backend';
import { useAuth } from './auth';
import type { ChatApi, Conversation, Message, SearchHit } from './types';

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
  send(body: string, parentId?: string | null): Promise<void>;
  edit(messageId: string, body: string): Promise<void>;
  remove(messageId: string): Promise<void>;
  react(messageId: string, emoji: string): Promise<void>;
  notifyTyping(): void;
  search(q: string): Promise<SearchHit[]>;
  error: string | null;
  clearError(): void;
}

const Ctx = createContext<ChatState | null>(null);

export function ChatProvider({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const api = useMemo<ChatApi | null>(() => (session ? backend.chat(session.userId) : null), [session]);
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
  const activeRef = useRef(activeId);
  activeRef.current = activeId;

  const fail = (e: unknown) => setError(e instanceof Error ? e.message : 'Something went wrong.');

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
        setConversations((cs) => (cs.some((c) => c.id === e.conversation.id) ? cs.map((c) => (c.id === e.conversation.id ? e.conversation : c)) : [...cs, e.conversation]));
        void api.listMessages(e.conversation.id).then((list) => setMessages((all) => ({ ...all, [e.conversation.id]: list })), () => {});
      } else if (e.type === 'typing' && e.userId !== me) {
        setTypingRaw((t) => ({ ...t, [e.conversationId]: { ...(t[e.conversationId] ?? {}), [e.userId]: Date.now() + TYPING_TTL_MS } }));
      }
    });
  }, [api, me, putMessage, setRead]);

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
    const at = new Date().toISOString();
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
    async send(body, parentId = null) {
      if (!api || !activeRef.current) return;
      try {
        putMessage(await api.sendMessage(activeRef.current, body, parentId));
        lastTypingSent.current = 0;
      } catch (e) {
        fail(e);
        throw e;
      }
    },
    async edit(id, body) {
      if (api) await api.editMessage(id, body).catch(fail);
    },
    async remove(id) {
      if (api) await api.deleteMessage(id).catch(fail);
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
  };

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useChat(): ChatState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useChat must be used inside <ChatProvider>');
  return v;
}
