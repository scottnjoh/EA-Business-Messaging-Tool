/** Shared domain types for Parley. */

export type PresenceStatus = 'online' | 'away' | 'offline';

/** A workspace member's public profile (mirrors the `profiles` table). */
export interface Profile {
  id: string;
  email: string;
  fullName: string;
  title: string | null;
  department: string | null;
  avatarUrl: string | null;
  /** Index into AVATAR_COLORS, so every person keeps the same colour. */
  color: number;
  statusText: string | null;
  role: 'member' | 'admin';
}

/** The fields a person may change on their own profile. */
export type ProfileUpdate = Partial<Pick<Profile, 'fullName' | 'title' | 'department' | 'statusText' | 'color' | 'avatarUrl'>>;

export interface Session {
  userId: string;
  email: string;
}

/** Map of userId -> live presence status. People missing from the map are offline. */
export type PresenceMap = Record<string, PresenceStatus>;

/**
 * Everything the UI needs from a backend. Two implementations exist:
 * - supabaseBackend: the real one (Supabase Auth, Postgres, Realtime)
 * - demoBackend: runs fully in the browser with the design's demo people,
 *   used when no Supabase keys are configured (e.g. the preview link).
 */
export interface Backend {
  readonly mode: 'supabase' | 'demo';
  getSession(): Promise<Session | null>;
  onAuthChange(cb: (s: Session | null) => void): () => void;
  signIn(email: string, password: string, remember: boolean): Promise<void>;
  signOut(): Promise<void>;
  /** Emails a password-reset link. Always resolves, so it never reveals whether an email exists. */
  requestPasswordReset(email: string): Promise<void>;
  /** Sets a new password for the signed-in user (after a reset or invite link). */
  setPassword(password: string): Promise<void>;
  listProfiles(): Promise<Profile[]>;
  updateMyProfile(userId: string, patch: ProfileUpdate): Promise<Profile>;
  uploadAvatar(userId: string, file: File): Promise<string>;
  /**
   * Joins the workspace presence channel as `userId` with `status`.
   * Returns controls to change your status and to leave.
   */
  joinPresence(userId: string, status: PresenceStatus, onChange: (m: PresenceMap) => void): {
    setStatus(s: PresenceStatus): void;
    leave(): void;
  };
}
