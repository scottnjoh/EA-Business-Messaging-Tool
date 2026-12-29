import { clearDrafts } from './drafts';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { backend } from './backend';
import { computeStatus, type StatusChoice } from './presence';
import type { PresenceMap, PresenceStatus, Profile, ProfileUpdate, Session, Workspace } from './types';

const K_WORKSPACE = 'parley.workspace';

interface AuthState {
  /** undefined while the saved session is still loading. */
  session: Session | null | undefined;
  me: Profile | null;
  /** People in the current workspace. */
  people: Profile[];
  /** Your workspaces; undefined while loading. */
  workspaces: Workspace[] | undefined;
  /** The workspace you're looking at (null if you're in none). */
  workspace: Workspace | null;
  switchWorkspace(id: string): void;
  refreshWorkspaces(): Promise<void>;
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
  const [myself, setMyself] = useState<Profile | null>(null);
  const [workspaces, setWorkspaces] = useState<Workspace[] | undefined>(undefined);
  const [workspaceId, setWorkspaceId] = useState<string | null>(() => globalThis.localStorage?.getItem(K_WORKSPACE) ?? null);
  const [presence, setPresence] = useState<PresenceMap>({});
  const [statusChoice, setStatusChoice] = useState<StatusChoice>('auto');
  const [myStatus, setMyStatus] = useState<PresenceStatus>('online');
  const lastActivity = useRef(Date.now());
  const presenceCtl = useRef<ReturnType<typeof backend.joinPresence> | null>(null);

  // Load the saved session and follow sign-in / sign-out.
  useEffect(() => {
    void backend.getSession().then(setSession);
    return backend.onAuthChange((next) => {
      // Signed out (here, or from another device): unsent drafts don't stay behind on this device.
      if (!next) clearDrafts();
      setSession(next);
    });
  }, []);

  const refreshWorkspaces = useCallback(async () => {
    setWorkspaces(await backend.listWorkspaces());
  }, []);

  useEffect(() => {
    if (!session) {
      setWorkspaces(undefined);
      setMyself(null);
      return;
    }
    void refreshWorkspaces().catch(() => setWorkspaces([]));
    void backend.myProfile(session.userId).then(setMyself, () => {});
  }, [session, refreshWorkspaces]);

  // The saved choice if you're still in it, otherwise your first workspace.
  const workspace = useMemo(
    () => workspaces?.find((w) => w.id === workspaceId) ?? workspaces?.[0] ?? null,
    [workspaces, workspaceId],
  );
  const switchWorkspace = useCallback((id: string) => {
    localStorage.setItem(K_WORKSPACE, id);
    setWorkspaceId(id);
  }, []);

  const refreshPeople = useCallback(async () => {
    setPeople(workspace ? await backend.listProfiles(workspace.id) : []);
  }, [workspace]);

  useEffect(() => {
    if (session && workspace) void refreshPeople();
    else setPeople([]);
  }, [session, workspace, refreshPeople]);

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

  // In a workspace, you as listed there (with your role in it); otherwise your own profile.
  const me = useMemo(() => {
    const inWs = people.find((p) => p.id === session?.userId);
    if (inWs) return { ...inWs, owner: myself?.owner ?? inWs.owner };
    return workspace ? null : myself;
  }, [people, session, myself, workspace]);

  const updateProfile = useCallback(
    async (patch: ProfileUpdate) => {
      if (!session) return;
      const updated = await backend.updateMyProfile(session.userId, patch);
      setPeople((list) => list.map((p) => (p.id === updated.id ? { ...updated, role: p.role } : p)));
      setMyself((m) => (m ? { ...m, ...updated, role: m.role } : m));
    },
    [session],
  );

  const value: AuthState = { session, me, people, workspaces, workspace, switchWorkspace, refreshWorkspaces, presence, myStatus, statusChoice, setStatusChoice, updateProfile, refreshPeople };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth must be used inside <AuthProvider>');
  return v;
}
