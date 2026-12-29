import { useSyncExternalStore } from 'react';

/**
 * What someone was typing in a chat and has not sent: kept as that chat's draft, so leaving the
 * chat (or closing EA Meet) doesn't lose it. One draft per chat and one per thread, per person,
 * on this device only. Signing out removes them (lib/auth.tsx).
 *
 * `where`: the chat's id, or "chat id#message id" for a reply in a thread.
 */
const PREFIX = 'eameet.draft.';
const LONGEST = 20_000; // far more than a message may hold: nothing typed is cut
const subs = new Set<() => void>();
const changed = () => subs.forEach((f) => f());
const keyOf = (userId: string, where: string) => `${PREFIX}${userId}.${where}`;

export function readDraft(userId: string, where: string): string {
  if (!userId) return '';
  try {
    return localStorage.getItem(keyOf(userId, where)) ?? '';
  } catch {
    return '';
  }
}

/** Text with only spaces in it is no draft. */
export function writeDraft(userId: string, where: string, text: string): void {
  if (!userId) return;
  try {
    if (text.trim()) localStorage.setItem(keyOf(userId, where), text.slice(0, LONGEST));
    else localStorage.removeItem(keyOf(userId, where));
  } catch {
    /* the device's storage is full or closed: the text stays in the box as before */
  }
  changed();
}

/** Every draft on this device, whoever's: on signing out. */
export function clearDrafts(): void {
  try {
    Object.keys(localStorage).filter((k) => k.startsWith(PREFIX)).forEach((k) => localStorage.removeItem(k));
  } catch {
    /* nothing to remove */
  }
  changed();
}

/** The chats in which this person has a draft waiting (in the chat itself or in one of its threads). */
function chatsWithDraft(userId: string): string {
  if (!userId) return '';
  try {
    const mine = `${PREFIX}${userId}.`;
    return [...new Set(Object.keys(localStorage).filter((k) => k.startsWith(mine)).map((k) => k.slice(mine.length).split('#')[0]))].sort().join(' ');
  } catch {
    return '';
  }
}

/** For the chat list: which chats to mark "Draft". Follows typing as it happens. */
export function useDraftChats(userId: string): Set<string> {
  const ids = useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => chatsWithDraft(userId));
  return new Set(ids ? ids.split(' ') : []);
}
