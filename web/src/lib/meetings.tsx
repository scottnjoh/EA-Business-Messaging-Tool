import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { backend } from './backend';
import { useAuth } from './auth';
import { useChat } from './chat';
import type { Meeting, MeetingApi, NewMeeting } from './types';
import { locale } from './i18n';

interface MeetingsState {
  /** Meetings in your conversations by start time, cancelled ones included. */
  meetings: Meeting[];
  error: string | null;
  clearError(): void;
  /** Schedules it and posts a note in the conversation. Returns the id, or null if it failed. */
  schedule(m: NewMeeting): Promise<string | null>;
  update(id: string, m: Omit<NewMeeting, 'conversationId' | 'repeat'>): Promise<boolean>;
  cancel(id: string): Promise<boolean>;
  /** This date and every later one of the series. */
  cancelSeries(id: string): Promise<boolean>;
}

const Ctx = createContext<MeetingsState | null>(null);

/** "Thu 3 Dec, 3:00 PM" in the reader's own time zone. */
export function meetingWhen(iso: string): string {
  return new Date(iso).toLocaleString(locale, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}
/** "3 Dec 2026" */
export function meetingDay(iso: string): string {
  return new Date(iso).toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' });
}
export function meetingEnd(m: Pick<Meeting, 'startsAt' | 'durationMin'>): number {
  return new Date(m.startsAt).getTime() + m.durationMin * 6e4;
}
/** Happening now (or starting within 5 minutes), and not cancelled. */
export function meetingIsOn(m: Meeting, now = Date.now()): boolean {
  return !m.cancelledAt && now >= new Date(m.startsAt).getTime() - 5 * 6e4 && now < meetingEnd(m);
}
export function durationLabel(min: number): string {
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const r = min % 60;
  return r ? `${h} h ${r} min` : `${h} h`;
}

export function MeetingsProvider({ children }: { children: ReactNode }) {
  const { session, workspace } = useAuth();
  const wsId = workspace?.id ?? null;
  const api = useMemo<MeetingApi | null>(() => (session ? backend.meetings(session.userId) : null), [session]);
  const chatApi = useMemo(() => (session && wsId ? backend.chat(session.userId, wsId) : null), [session, wsId]);
  const [allMeetings, setMeetings] = useState<Meeting[]>([]);
  // Only this workspace's meetings (the ones in its conversations).
  const { conversations } = useChat();
  const meetings = useMemo(() => {
    const here = new Set(conversations.map((c) => c.id));
    return allMeetings.filter((m) => here.has(m.conversationId));
  }, [allMeetings, conversations]);
  const [error, setError] = useState<string | null>(null);
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : 'Something went wrong.');

  const reload = useCallback(() => {
    if (api) void api.list().then(setMeetings, () => {});
  }, [api]);

  useEffect(() => {
    if (!api) {
      setMeetings([]);
      return;
    }
    reload();
    const off = api.subscribe(reload);
    // Joining or leaving a conversation changes which meetings you see.
    const t = window.setInterval(reload, 60_000);
    return () => {
      off();
      window.clearInterval(t);
    };
  }, [api, reload]);

  const value: MeetingsState = {
    meetings,
    error,
    clearError: () => setError(null),
    async schedule(m) {
      if (!api) return null;
      try {
        const id = await api.schedule(m);
        reload();
        // Let the conversation know. If posting isn't allowed there, the meeting still stands.
        chatApi?.sendMessage(m.conversationId, `📅 **Meeting scheduled: ${m.title.trim()}**\n${meetingWhen(m.startsAt)} · ${durationLabel(m.durationMin)}${m.repeat ? ` · ${m.repeat.label}, until ${meetingDay(m.repeat.starts[m.repeat.starts.length - 1])}` : ''}`).catch(() => {});
        return id;
      } catch (e) {
        fail(e);
        return null;
      }
    },
    async update(id, m) {
      if (!api) return false;
      try {
        await api.update(id, m);
        reload();
        return true;
      } catch (e) {
        fail(e);
        return false;
      }
    },
    cancel: (id) => stop((a) => a.cancel(id)),
    cancelSeries: (id) => stop((a) => a.cancelSeries(id)),
  };
  async function stop(how: (a: MeetingApi) => Promise<void>): Promise<boolean> {
    if (!api) return false;
    try {
      await how(api);
      reload();
      return true;
    } catch (e) {
      fail(e);
      return false;
    }
  }
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useMeetings(): MeetingsState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useMeetings must be used inside <MeetingsProvider>');
  return v;
}
