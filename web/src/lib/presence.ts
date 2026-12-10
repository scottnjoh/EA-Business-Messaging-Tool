import type { PresenceStatus } from './types';

/** After this long with no keyboard, mouse or touch activity you show as away. */
export const IDLE_AFTER_MS = 5 * 60 * 1000;

/** What a person has chosen in the status menu. "auto" follows their activity. */
export type StatusChoice = 'auto' | 'away';

/**
 * Works out the status to broadcast.
 * - Chosen "away" always wins.
 * - Otherwise: away when idle for IDLE_AFTER_MS or when the tab is hidden that long, else online.
 */
export function computeStatus(opts: {
  choice: StatusChoice;
  now: number;
  lastActivity: number;
}): PresenceStatus {
  if (opts.choice === 'away') return 'away';
  return opts.now - opts.lastActivity >= IDLE_AFTER_MS ? 'away' : 'online';
}

/** Label shown under your name in the sidebar's "me" card. */
export function statusLabel(s: PresenceStatus): string {
  return s === 'online' ? 'Active' : s === 'away' ? 'Away' : 'Offline';
}

/** CSS modifier for the avatar dot, matching the design's `.dot`, `.dot.away`, `.dot.off`. */
export function dotClass(s: PresenceStatus): string {
  return s === 'online' ? '' : s === 'away' ? 'away' : 'off';
}

/** Sort order for member lists: online, then away, then offline, then by name. */
export function presenceRank(s: PresenceStatus): number {
  return s === 'online' ? 0 : s === 'away' ? 1 : 2;
}
