import type { Conversation, Message, Profile } from './types';
import { count, locale, tr } from './i18n';

/** Same limit as the database check constraint. */
export const MAX_MESSAGE_LENGTH = 4000;

/** Emoji offered in the reaction picker. */
export const QUICK_EMOJI = ['👍', '❤️', '😂', '🎉', '🔥', '🙌', '👀', '✅'];

/** Trims outer whitespace and collapses runs of 3+ blank lines. */
export function normaliseBody(body: string): string {
  return body.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** Display name of a conversation: "#name" for channels, the other person's name for DMs. */
export function conversationTitle(c: Conversation, meId: string, people: Profile[]): string {
  if (c.kind !== 'dm') return c.name;
  const other = people.find((p) => p.id === (c.memberIds.find((m) => m !== meId) ?? meId));
  return other?.fullName ?? 'Direct message';
}

/** The other person in a DM. */
export function dmPartner(c: Conversation, meId: string): string | null {
  return c.kind === 'dm' ? (c.memberIds.find((m) => m !== meId) ?? meId) : null;
}

/** Top-level messages newer than your last read, not written by you. Thread replies don't count. */
export function unreadCount(c: Conversation, messages: Message[] | undefined, meId: string, lastMessageAt?: string): number {
  const read = c.lastReadAt[meId] ?? '';
  if (!messages) return lastMessageAt && lastMessageAt > read ? 1 : 0;
  return messages.filter((m) => !m.parentId && !m.deletedAt && m.authorId !== meId && m.createdAt > read).length;
}

/** People (other than the author) whose last read is at or after the message. */
export function seenBy(c: Conversation, m: Message): string[] {
  return Object.entries(c.lastReadAt)
    .filter(([uid, at]) => uid !== m.authorId && at >= m.createdAt)
    .map(([uid]) => uid);
}

/** Groups thread replies under their parent. */
export function threadIndex(messages: Message[]): Map<string, Message[]> {
  const map = new Map<string, Message[]>();
  for (const m of messages) {
    if (!m.parentId) continue;
    const list = map.get(m.parentId) ?? [];
    list.push(m);
    map.set(m.parentId, list);
  }
  return map;
}

/** 0 today, 1 yesterday… by the calendar. */
export function daysAgo(iso: string, now = new Date()): number {
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  return Math.round((start(now) - start(new Date(iso))) / 864e5);
}

/** "Today", "Yesterday" or "Monday 7 December" for day dividers. */
export function dayLabel(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const diff = daysAgo(iso, now);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  return d.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' });
}

export function timeLabel(iso: string): string {
  return new Date(iso).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
}

/** Short time for lists: "9:12" today, "Wed" this week, else "7 Dec". */
export function listTime(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const days = (now.getTime() - d.getTime()) / 864e5;
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
  if (days < 6) return d.toLocaleDateString(locale, { weekday: 'short' });
  return d.toLocaleDateString(locale, { day: 'numeric', month: 'short' });
}

/** "2 min ago", "3 h ago". */
export function relative(iso: string, now = Date.now()): string {
  const s = Math.max(0, (now - new Date(iso).getTime()) / 1000);
  if (s < 60) return tr('just now');
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

/** Plain-text preview of a message body for lists (markdown marks removed). */
export function preview(body: string): string {
  return body.replace(/\*\*(.+?)\*\*/g, '$1').replace(/_(.+?)_/g, '$1').replace(/`([^`]+)`/g, '$1').replace(/\s+/g, ' ').trim();
}

/** "1 member", "3 members" ("person" becomes "people"). */
export function plural(n: number, word: string): string {
  return count(n, word, word === 'person' ? 'people' : `${word}s`);
}

/** One-line summary of a message for lists: its text, or its files when it has no text. */
export function messagePreview(m: Pick<Message, 'body' | 'files'>): string {
  const text = preview(m.body);
  if (text) return text;
  const n = m.files?.length ?? 0;
  return n === 1 ? `📎 ${m.files[0].name}` : n ? `📎 ${n} files` : '';
}
