import type { ChatApi, Conversation, Meeting, MeetingApi, NewMeeting } from './types';

/**
 * Demo meetings: the design's day of meetings (seeded fresh each day), plus anything you
 * schedule, kept in localStorage. Applies the database's rules: members only, calls must be
 * allowed, only the organiser or a conversation admin can change or cancel.
 */
const KEY = 'parley.demo.meetings.v1';

interface Saved {
  created: Meeting[];
  /** Changes to seeded meetings (moved, renamed, cancelled). */
  changed: Record<string, Partial<Meeting>>;
}

function seeded(): Meeting[] {
  const day = new Date();
  day.setHours(0, 0, 0, 0);
  const at = (h: number, m: number, d = 0) => new Date(day.getTime() + d * 864e5 + (h * 60 + m) * 6e4).toISOString();
  const m = (id: string, conversationId: string, title: string, startsAt: string, durationMin: number, createdBy: string, agenda = ''): Meeting => ({
    id, conversationId, title, agenda, startsAt, durationMin, createdBy, cancelledAt: null, seriesId: null,
  });
  return [
    m('mt-huddle', 'c-launch', 'Daily launch huddle', at(9, 30), 30, 'u-ao', 'Blockers, today’s assets, launch checklist.'),
    m('mt-client', 'c-cs', 'Client review — Northwind', at(13, 0), 45, 'u-ka', 'Walk Northwind through the new onboarding and the pricing tiers.'),
    m('mt-onboard', 'g-q1', 'Onboarding flow walkthrough', at(15, 0), 60, 'u-sn', 'You present the new onboarding screens. Share your screen.'),
    m('mt-finance', 'c-finance', 'Finance weekly sync', at(16, 30), 30, 'u-dm', 'Budget vs. actuals, open invoices.'),
    m('mt-lead', 'g-lead', 'Leadership priorities', at(10, 0, 1), 45, 'u-ka'),
    m('mt-design', 'c-design', 'Design critique', at(14, 0, 2), 60, 'u-ao', 'Banner variants and the dashboard empty states.'),
    m('mt-retro', 'g-q1', 'Launch retro', at(11, 0, 5), 60, 'u-ao'),
    m('mt-past', 'c-launch', 'Launch plan kickoff', at(10, 0, -2), 60, 'u-sn'),
  ];
}

function load(): Saved {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return JSON.parse(raw) as Saved;
  } catch {
    /* start fresh */
  }
  return { created: [], changed: {} };
}
const save = (s: Saved) => localStorage.setItem(KEY, JSON.stringify(s));
const uid = () => Math.random().toString(36).slice(2, 10);
const bc = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('parley-meetings') : null;

export function createDemoMeetings(userId: string, chat: ChatApi): MeetingApi {
  const subs = new Set<() => void>();
  const emit = () => {
    subs.forEach((f) => f());
    bc?.postMessage('changed');
  };
  if (bc) bc.onmessage = () => subs.forEach((f) => f());

  const all = (): Meeting[] => {
    const s = load();
    return [...seeded().map((m) => ({ ...m, ...s.changed[m.id] })), ...s.created].sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  };
  const conv = async (id: string): Promise<Conversation> => {
    const c = (await chat.listConversations()).find((x) => x.id === id);
    if (!c) throw new Error('Not a member');
    return c;
  };
  const check = (m: Pick<NewMeeting, 'title' | 'durationMin' | 'agenda'>) => {
    if (!m.title.trim() || m.title.trim().length > 120) throw new Error('Give the meeting a title (up to 120 characters).');
    if (m.durationMin < 5 || m.durationMin > 480) throw new Error('Meetings last 5 minutes to 8 hours.');
    if (m.agenda.length > 2000) throw new Error('The agenda is too long.');
  };
  const editable = async (id: string) => {
    const m = all().find((x) => x.id === id);
    if (!m) throw new Error('Meeting not found');
    const c = await conv(m.conversationId);
    if (m.createdBy !== userId && c.roles[userId] !== 'admin') throw new Error('Only the organiser or an admin can change this meeting');
    return m;
  };
  const patch = (id: string, p: Partial<Meeting>) => {
    const s = load();
    const i = s.created.findIndex((x) => x.id === id);
    if (i >= 0) s.created[i] = { ...s.created[i], ...p };
    else s.changed[id] = { ...s.changed[id], ...p };
    save(s);
    emit();
  };

  return {
    async list() {
      const mine = new Set((await chat.listConversations()).map((c) => c.id));
      return all().filter((m) => mine.has(m.conversationId));
    },
    async schedule(m) {
      const c = await conv(m.conversationId);
      if (!c.allowCalls) throw new Error('Calls are turned off here');
      check(m);
      const { repeat, ...one } = m;
      const starts = repeat?.starts ?? [m.startsAt];
      if (starts.length < 1 || starts.length > 60) throw new Error('A meeting can repeat up to 60 times.');
      if (starts.some((t) => new Date(t).getTime() < Date.now() - 5 * 6e4)) throw new Error('Pick a time in the future');
      const s = load();
      const seriesId = starts.length > 1 ? `ms-${uid()}` : null;
      const made = starts.map((startsAt) => ({ ...one, startsAt, title: m.title.trim(), id: `mt-${uid()}`, createdBy: userId, cancelledAt: null, seriesId }));
      s.created.push(...made);
      save(s);
      emit();
      return made[0].id;
    },
    async update(id, m) {
      const cur = await editable(id);
      if (cur.cancelledAt) throw new Error('This meeting was cancelled');
      check(m);
      patch(id, { ...m, title: m.title.trim() });
    },
    async cancel(id) {
      await editable(id);
      patch(id, { cancelledAt: new Date().toISOString() });
    },
    async cancelSeries(id) {
      const m = await editable(id);
      for (const x of all()) {
        if (!x.cancelledAt && (x.id === id || (m.seriesId && x.seriesId === m.seriesId && x.startsAt >= m.startsAt))) patch(x.id, { cancelledAt: new Date().toISOString() });
      }
    },
    subscribe(onChange) {
      subs.add(onChange);
      return () => {
        subs.delete(onChange);
      };
    },
  };
}
