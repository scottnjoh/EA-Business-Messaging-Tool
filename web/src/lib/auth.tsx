import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { backend } from './backend';
import { computeStatus, type StatusChoice } from './presence';
import type { PresenceMap, PresenceStatus, Profile, ProfileUpdate, Session } from './types';

interface AuthState {
  /** undefined while the saved session is still loading. */
  session: Session | null | undefined;
  me: Profile | null;
  people: Profile[];
  presence: PresenceMap;
  myStatus: PresenceStatus;
  statusChoice: StatusChoice;
  setStatusChoice(c: StatusChoice): void;
  updateProfile(patch: ProfileUpdate): Promise<void>;
  refreshPeople(): Promise<void>;
}

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [people, setPeople] = useState<Profile[]>([]);
  const [presence, setPresence] = useState<PresenceMap>({});
  const [statusChoice, setStatusChoice] = useState<StatusChoice>('auto');
  const [myStatus, setMyStatus] = useState<PresenceStatus>('online');
  const lastActivity = useRef(Date.now());
  const presenceCtl = useRef<ReturnType<typeof backend.joinPresence> | null>(null);

  // Load the saved session and follow sign-in / sign-out.
  useEffect(() => {
    void backend.getSession().then(setSession);
    return backend.onAuthChange(setSession);
  }, []);

  const refreshPeople = useCallback(async () => {
    setPeople(await backend.listProfiles());
  }, []);

  useEffect(() => {
    if (session) void refreshPeople();
    else setPeople([]);
  }, [session, refreshPeople]);

  // Join presence while signed in.
  useEffect(() => {
    if (!session) return;
    const ctl = backend.joinPresence(session.userId, 'online', setPresence);
    presenceCtl.current = ctl;
    return () => {
      ctl.leave();
      presenceCtl.current = null;
      setPresence({});
    };
  }, [session]);

  // Track activity; re-check idle every 15 seconds and when the tab is shown again.
  useEffect(() => {
    if (!session) return;
    const bump = () => (lastActivity.current = Date.now());
    const events = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'] as const;
    events.forEach((e) => window.addEventListener(e, bump, { passive: true }));
    const tick = () => setMyStatus(computeStatus({ choice: statusChoice, now: Date.now(), lastActivity: lastActivity.current }));
    const onVis = () => {
      if (document.visibilityState === 'visible') bump();
      tick();
    };
    document.addEventListener('visibilitychange', onVis);
    tick();
    const t = window.setInterval(tick, 15_000);
    return () => {
      events.forEach((e) => window.removeEventListener(e, bump));
      document.removeEventListener('visibilitychange', onVis);
      window.clearInterval(t);
    };
  }, [session, statusChoice]);

  useEffect(() => {
    presenceCtl.current?.setStatus(myStatus);
  }, [myStatus]);

  const me = useMemo(() => people.find((p) => p.id === session?.userId) ?? null, [people, session]);

  const updateProfile = useCallback(
    async (patch: ProfileUpdate) => {
      if (!session) return;
      const updated = await backend.updateMyProfile(session.userId, patch);
      setPeople((list) => list.map((p) => (p.id === updated.id ? updated : p)));
    },
    [session],
  );

  const value: AuthState = { session, me, people, presence, myStatus, statusChoice, setStatusChoice, updateProfile, refreshPeople };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth must be used inside <AuthProvider>');
  return v;
}
