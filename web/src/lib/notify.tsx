/**
 * Notifications: the bell's list (mentions, missed calls, meetings about to start) and
 * desktop alerts / sounds for new messages, calls and meetings, following Settings.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from './auth';
import { useCalls } from './calls';
import { useChat } from './chat';
import { conversationTitle, messagePreview } from './chatRules';
import { appInFront, incomingCallAttention, showDesktopAlert } from './desktop';
import { useLater } from './later';
import { meetingIsOn, useMeetings } from './meetings';
import { getPrefs } from './prefs';
import type { Conversation, Message, Profile } from './types';

export interface FeedItem {
  id: string;
  kind: 'mention' | 'missed' | 'meeting' | 'reminder';
  at: string;
  title: string;
  body: string;
  conversationId: string;
  /** Who it's from (mentions and missed calls). */
  personId: string | null;
  messageId?: string;
  meetingId?: string;
}

const WEEK = 7 * 864e5;
const seenSubs = new Set<() => void>();

/** Does this message @mention you (by first name, as the composer and RichText do)? */
export function mentionsMe(body: string, me: Pick<Profile, 'fullName'>): boolean {
  const first = me.fullName.split(' ')[0];
  if (!first) return false;
  const esc = first.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`@${esc}\\b`, 'i').test(body) || /@(everyone|here|channel)\b/i.test(body);
}

/** Should this new message alert you under the chosen level? */
export function shouldAlert(m: Message, c: Conversation, me: Profile, level: 'all' | 'mentions' | 'none'): boolean {
  if (level === 'none' || m.authorId === me.id || m.deletedAt || c.mutedBy.includes(me.id)) return false;
  if (level === 'all') return true;
  return c.kind === 'dm' || mentionsMe(m.body, me);
}

export function useNotificationFeed() {
  const { me, people } = useAuth();
  const chat = useChat();
  const calls = useCalls();
  const { meetings } = useMeetings();
  const { saved } = useLater();
  const meId = me?.id ?? '';
  const seenKey = `parley.notif.seen.${meId}`;
  const [seenAt, setSeenAt] = useState(() => localStorage.getItem(seenKey) ?? '');
  // The rail's badge and the open list share one "seen" time.
  useEffect(() => {
    const f = () => setSeenAt(localStorage.getItem(seenKey) ?? '');
    seenSubs.add(f);
    return () => {
      seenSubs.delete(f);
    };
  }, [seenKey]);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(t);
  }, []);

  const items = useMemo<FeedItem[]>(() => {
    if (!me) return [];
    const title = (id: string) => {
      const c = chat.conversations.find((x) => x.id === id);
      return c ? (c.kind === 'channel' ? '#' : '') + conversationTitle(c, meId, people) : '';
    };
    const name = (id: string) => people.find((p) => p.id === id)?.fullName ?? 'Someone';
    const out: FeedItem[] = [];
    for (const [cid, list] of Object.entries(chat.messages)) {
      for (const m of list) {
        if (m.authorId === meId || m.deletedAt || now - new Date(m.createdAt).getTime() > WEEK) continue;
        if (!mentionsMe(m.body, me)) continue;
        out.push({ id: `m:${m.id}`, kind: 'mention', at: m.createdAt, title: `${name(m.authorId)} mentioned you in ${title(cid)}`, body: messagePreview(m), conversationId: cid, personId: m.authorId, messageId: m.id });
      }
    }
    for (const c of calls.calls) {
      const mine = c.participants.find((p) => p.userId === meId);
      if (!mine || mine.state !== 'missed' || now - new Date(c.startedAt).getTime() > WEEK) continue;
      out.push({ id: `c:${c.id}`, kind: 'missed', at: c.startedAt, title: `Missed call from ${name(c.startedBy)}`, body: title(c.conversationId), conversationId: c.conversationId, personId: c.startedBy });
    }
    for (const m of meetings) {
      const start = new Date(m.startsAt).getTime();
      if (m.cancelledAt || !(meetingIsOn(m, now) || (start > now && start - now < 60 * 6e4))) continue;
      const mins = Math.round((start - now) / 6e4);
      out.push({
        id: `t:${m.id}`, kind: 'meeting', at: new Date(Math.min(start - 15 * 6e4, now)).toISOString(), title: m.title,
        body: `${mins > 0 ? `Starts in ${mins} min` : 'Happening now'} · ${title(m.conversationId)}`, conversationId: m.conversationId, personId: null, meetingId: m.id,
      });
    }
    for (const { message: m, remindAt } of saved) {
      const at = remindAt ? new Date(remindAt).getTime() : Infinity;
      if (!remindAt || at > now || now - at > WEEK || !title(m.conversationId)) continue;
      out.push({ id: `r:${m.id}:${remindAt}`, kind: 'reminder', at: remindAt, title: `Reminder: message from ${m.authorId === meId ? 'you' : name(m.authorId)}`, body: messagePreview(m), conversationId: m.conversationId, personId: null, messageId: m.id });
    }
    return out.sort((a, b) => b.at.localeCompare(a.at));
  }, [me, meId, people, chat.messages, chat.conversations, calls.calls, meetings, saved, now]);

  const unseen = items.filter((i) => i.at > seenAt).length;
  const markSeen = () => {
    const t = new Date().toISOString();
    localStorage.setItem(seenKey, t);
    seenSubs.forEach((f) => f());
  };
  return { items, unseen, seenAt, markSeen };
}

/** A short two-note chime (no audio files needed). */
export function chime() {
  const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return;
  try {
    const ctx = new AC();
    [0, 0.12].forEach((at, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = i ? 1046 : 784;
      g.gain.setValueAtTime(0.0001, ctx.currentTime + at);
      g.gain.exponentialRampToValueAtTime(0.08, ctx.currentTime + at + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + at + 0.25);
      o.connect(g).connect(ctx.destination);
      o.start(ctx.currentTime + at);
      o.stop(ctx.currentTime + at + 0.27);
    });
    window.setTimeout(() => void ctx.close(), 600);
  } catch {
    /* sound is optional */
  }
}

function desktopAlert(title: string, body: string, tag: string, onClick: () => void) {
  // The desktop app shows a Windows alert; a browser uses its own alerts, as before.
  if (showDesktopAlert(title, body, onClick)) return;
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  try {
    const n = new Notification(title, { body, tag, icon: './icons/icon-192.png' });
    n.onclick = () => {
      window.focus();
      onClick();
      n.close();
    };
  } catch {
    /* some browsers only allow alerts from a service worker */
  }
}

/** Watches for new messages, calls and meetings and alerts you as Settings says. Renders nothing. */
export function AlertsWatcher({ onOpenConversation }: { onOpenConversation(id: string, messageId?: string): void }) {
  const { me, people } = useAuth();
  const chat = useChat();
  const calls = useCalls();
  const { meetings } = useMeetings();
  const { saved } = useLater();
  const seen = useRef<Set<string> | null>(null);
  const openRef = useRef(onOpenConversation);
  openRef.current = onOpenConversation;

  // New messages.
  useEffect(() => {
    if (!me || !chat.ready) return;
    const all = Object.values(chat.messages).flat();
    if (!seen.current) {
      seen.current = new Set(all.map((m) => m.id)); // what was there when you opened EA Meet
      return;
    }
    const prefs = getPrefs();
    let sound = false;
    for (const m of all) {
      if (seen.current.has(m.id)) continue;
      seen.current.add(m.id);
      const c = chat.conversations.find((x) => x.id === m.conversationId);
      if (!c || !shouldAlert(m, c, me, prefs.notify)) continue;
      const looking = appInFront() && chat.activeId === c.id;
      if (looking) continue;
      sound = true;
      if (!appInFront()) {
        const who = people.find((p) => p.id === m.authorId)?.fullName ?? 'Someone';
        const where = c.kind === 'dm' ? who : `${who} in ${c.kind === 'channel' ? '#' : ''}${conversationTitle(c, me.id, people)}`;
        desktopAlert(where, messagePreview(m), `msg-${c.id}`, () => openRef.current(c.id));
      }
    }
    if (sound && prefs.sounds) chime();
  }, [chat.messages, chat.ready, chat.conversations, chat.activeId, me, people]);

  // Incoming calls while EA Meet is in the background (the ring card shows when it's in front).
  const rung = useRef<string | null>(null);
  useEffect(() => {
    const call = calls.incoming;
    if (!call || !me || rung.current === call.id) return;
    rung.current = call.id;
    if (appInFront()) return;
    // Desktop app: bring the window back from the tray so the ringing call can be answered.
    incomingCallAttention();
    if (getPrefs().notify === 'none') return;
    const who = people.find((p) => p.id === call.startedBy)?.fullName ?? 'Someone';
    desktopAlert(`${who} is calling`, 'Open EA Meet to answer.', `call-${call.id}`, () => {});
  }, [calls.incoming, me, people]);

  // A guest asks to join the call you're in.
  const asked = useRef<Set<string>>(new Set());
  const waiting = calls.currentCall?.guests?.filter((g) => g.state === 'waiting');
  useEffect(() => {
    const fresh = (waiting ?? []).filter((g) => !asked.current.has(g.id));
    if (!fresh.length) return;
    fresh.forEach((g) => asked.current.add(g.id));
    if (getPrefs().sounds) chime();
    if (!appInFront()) desktopAlert(`${fresh[0].name} wants to join the call`, 'Open EA Meet to let them in.', `guest-${fresh[0].id}`, () => {});
  }, [waiting]);

  // Meeting reminders, five minutes before.
  useEffect(() => {
    if (!me) return;
    const check = () => {
      const now = Date.now();
      for (const m of meetings) {
        const start = new Date(m.startsAt).getTime();
        const key = `parley.remind.${m.id}.${m.startsAt}`;
        if (m.cancelledAt || start - now > 5 * 6e4 || start - now < -60_000 || sessionStorage.getItem(key)) continue;
        sessionStorage.setItem(key, '1');
        if (getPrefs().notify === 'none') continue;
        if (getPrefs().sounds) chime();
        desktopAlert(m.title, 'Starts in 5 minutes. Click to open.', `meet-${m.id}`, () => openRef.current(m.conversationId));
      }
    };
    check();
    const t = window.setInterval(check, 30_000);
    return () => window.clearInterval(t);
  }, [meetings, me]);

  // Reminders on saved messages.
  useEffect(() => {
    if (!me) return;
    const check = () => {
      const now = Date.now();
      for (const { message: m, remindAt } of saved) {
        const at = remindAt ? new Date(remindAt).getTime() : Infinity;
        const key = `parley.reminded.${m.id}.${remindAt}`;
        // Late by up to a day still counts: the app may have been closed at the time.
        if (at > now || now - at > 864e5 || localStorage.getItem(key)) continue;
        localStorage.setItem(key, '1');
        if (getPrefs().notify === 'none') continue;
        if (getPrefs().sounds) chime();
        const who = m.authorId === me.id ? 'you' : people.find((p) => p.id === m.authorId)?.fullName ?? 'someone';
        desktopAlert(`Reminder: message from ${who}`, messagePreview(m), `remind-${m.id}`, () => openRef.current(m.conversationId, m.id));
      }
    };
    check();
    const t = window.setInterval(check, 15_000);
    return () => window.clearInterval(t);
  }, [saved, me, people]);

  return null;
}
