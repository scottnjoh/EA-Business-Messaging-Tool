import { MAX_MESSAGE_LENGTH, normaliseBody } from './chatRules';
import type { ChatApi, LaterApi, SavedMessage, ScheduledMessage } from './types';

/** Demo of send later and saved messages, kept in this browser, with the server's rules. */
interface Store {
  scheduled: ScheduledMessage[];
  saved: { messageId: string; conversationId: string; savedAt: string; remindAt: string | null }[];
}
const uid = () => Math.random().toString(36).slice(2, 10);

export function createDemoLater(userId: string, chat: ChatApi): LaterApi {
  const key = `parley.demo.later.${userId}`;
  const load = (): Store => {
    try {
      const raw = localStorage.getItem(key);
      if (raw) return JSON.parse(raw) as Store;
    } catch {
      /* start fresh */
    }
    return { scheduled: [], saved: [] };
  };
  const subs = new Set<() => void>();
  const save = (s: Store) => {
    localStorage.setItem(key, JSON.stringify(s));
    subs.forEach((f) => f());
  };
  const inFuture = (iso: string) => {
    if (!(new Date(iso).getTime() >= Date.now() - 6e4)) throw new Error('Pick a time in the future.');
  };
  const sendDue = () => {
    const due = load().scheduled.filter((x) => !x.error && new Date(x.sendAt).getTime() <= Date.now());
    for (const x of due) {
      const s = load();
      save({ ...s, scheduled: s.scheduled.filter((y) => y.id !== x.id) }); // taken out first, so another tab can't send it too
      chat.sendMessage(x.conversationId, x.body).catch((e: Error) => {
        const now = load();
        save({ ...now, scheduled: [...now.scheduled, { ...x, error: e.message }] });
      });
    }
  };

  return {
    async listScheduled() {
      return load().scheduled.sort((a, b) => a.sendAt.localeCompare(b.sendAt));
    },
    async schedule(conversationId, body, sendAt) {
      const text = normaliseBody(body);
      if (!text || text.length > MAX_MESSAGE_LENGTH) throw new Error('Message must be 1 to 4000 characters.');
      inFuture(sendAt);
      const s = load();
      save({ ...s, scheduled: [...s.scheduled, { id: `later-${uid()}`, conversationId, body: text, sendAt, error: null }] });
    },
    async cancelScheduled(id) {
      const s = load();
      save({ ...s, scheduled: s.scheduled.filter((x) => x.id !== id) });
    },
    async listSaved() {
      const out: SavedMessage[] = [];
      for (const x of load().saved) {
        const message = (await chat.listMessages(x.conversationId).catch(() => [])).find((m) => m.id === x.messageId && !m.deletedAt);
        if (message) out.push({ message, savedAt: x.savedAt, remindAt: x.remindAt });
      }
      return out.sort((a, b) => b.savedAt.localeCompare(a.savedAt));
    },
    async save(messageId, remindAt) {
      if (remindAt) inFuture(remindAt);
      const s = load();
      const had = s.saved.find((x) => x.messageId === messageId);
      if (had) return save({ ...s, saved: s.saved.map((x) => (x === had ? { ...x, remindAt } : x)) });
      for (const c of await chat.listConversations()) {
        if ((await chat.listMessages(c.id)).some((m) => m.id === messageId && !m.deletedAt)) {
          return save({ ...s, saved: [...s.saved, { messageId, conversationId: c.id, savedAt: new Date().toISOString(), remindAt }] });
        }
      }
      throw new Error('That message isn’t available.');
    },
    async unsave(messageId) {
      const s = load();
      save({ ...s, saved: s.saved.filter((x) => x.messageId !== messageId) });
    },
    subscribe(onChange) {
      subs.add(onChange);
      const t = window.setInterval(sendDue, 1000);
      return () => {
        subs.delete(onChange);
        window.clearInterval(t);
      };
    },
  };
}
