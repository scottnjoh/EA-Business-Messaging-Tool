import type { ServerApi, ServerSession } from './serverApi';
import type { TwoStepApi } from './types';

/** What a sign-in answers: signed in, or a ticket for the second step. */
export type SignInAnswer = ServerSession | { twoStep: string };

/** Tells the app when a sign-in is waiting for its second step. */
export function waitingRoom<T>() {
  let held: T | null = null;
  const listeners = new Set<(on: boolean) => void>();
  return {
    get: () => held,
    set(v: T | null) {
      held = v;
      listeners.forEach((l) => l(held !== null));
    },
    on(cb: (on: boolean) => void) {
      listeners.add(cb);
      return () => void listeners.delete(cb);
    },
  };
}

/** Two-step sign-in on the EA Meet server (server/src/auth.mjs). */
export function createServerTwoStep(api: ServerApi): { twoStep: TwoStepApi; accept(a: SignInAnswer): void } {
  const room = waitingRoom<string>();
  const accept = (a: SignInAnswer) => {
    if ('twoStep' in a) return room.set(a.twoStep);
    api.setSession(a);
    room.set(null);
  };
  return {
    accept,
    twoStep: {
      waiting: () => room.get() !== null,
      onWaiting: room.on,
      async finish(code) {
        accept(await api.post<ServerSession>('/auth/second-step', { ticket: room.get(), code: code.trim() }, { anonymous: true }));
      },
      cancel: () => room.set(null),
      async status() {
        const r = await api.get<{ on: boolean; codes_left: number }>('/auth/two-step');
        return { on: r.on, codesLeft: r.codes_left };
      },
      start: (password) => api.post('/auth/two-step/start', { password }),
      turnOn: async (code) => (await api.post<{ codes: string[] }>('/auth/two-step/on', { code })).codes,
      async turnOff(code) {
        await api.post('/auth/two-step/off', { code });
      },
    },
  };
}
