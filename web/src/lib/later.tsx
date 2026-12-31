import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { backend } from './backend';
import { useAuth } from './auth';
import { useChat } from './chat';
import type { LaterApi, SavedMessage, ScheduledMessage } from './types';

/** Messages you wrote to be sent later, and messages you saved, in this workspace. */
interface LaterState {
  scheduled: ScheduledMessage[];
  saved: SavedMessage[];
  /** Resolves to an error to show, or null when it worked. */
  sendLater(conversationId: string, body: string, at: Date): Promise<string | null>;
  cancelScheduled(id: string): Promise<boolean>;
  save(messageId: string, remindAt: Date | null): Promise<boolean>;
  unsave(messageId: string): Promise<boolean>;
  error: string | null;
  clearError(): void;
}

const Ctx = createContext<LaterState | null>(null);

export function LaterProvider({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const userId = session?.userId;
  const api = useMemo<LaterApi | null>(() => (userId ? backend.later(userId) : null), [userId]);
  const { conversations, messages } = useChat();
  const [allScheduled, setScheduled] = useState<ScheduledMessage[]>([]);
  const [allSaved, setSaved] = useState<SavedMessage[]>([]);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(() => {
    if (!api) return;
    void api.listScheduled().then(setScheduled, () => {});
    void api.listSaved().then(setSaved, () => {});
  }, [api]);
  useEffect(() => {
    if (!api) return;
    reload();
    return api.subscribe(reload);
  }, [api, reload]);

  const here = useMemo(() => new Set(conversations.map((c) => c.id)), [conversations]);
  const scheduled = useMemo(() => allScheduled.filter((x) => here.has(x.conversationId)), [allScheduled, here]);
  // Shown as the message is now: edited since, or deleted.
  const saved = useMemo(
    () => allSaved
      .filter((x) => here.has(x.message.conversationId))
      .map((x) => ({ ...x, message: messages[x.message.conversationId]?.find((m) => m.id === x.message.id) ?? x.message }))
      .filter((x) => !x.message.deletedAt),
    [allSaved, here, messages],
  );

  const run = async (fn: (a: LaterApi) => Promise<void>): Promise<string | null> => {
    if (!api) return 'Not signed in.';
    try {
      await fn(api);
      reload();
      return null;
    } catch (e) {
      return e instanceof Error ? e.message : 'Something went wrong.';
    }
  };
  const ok = async (fn: (a: LaterApi) => Promise<void>) => {
    const problem = await run(fn);
    if (problem) setError(problem);
    return !problem;
  };
  const value: LaterState = {
    scheduled,
    saved,
    sendLater: (conversationId, body, at) => run((a) => a.schedule(conversationId, body, at.toISOString())),
    cancelScheduled: (id) => ok((a) => a.cancelScheduled(id)),
    save: (id, remindAt) => ok((a) => a.save(id, remindAt ? remindAt.toISOString() : null)),
    unsave: (id) => ok((a) => a.unsave(id)),
    error,
    clearError: () => setError(null),
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useLater(): LaterState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useLater must be used inside <LaterProvider>');
  return v;
}
