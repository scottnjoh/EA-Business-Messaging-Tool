import { useMemo, useState, type FormEvent } from 'react';
import { useAuth } from '../lib/auth';
import { useCalls, useNow } from '../lib/calls';
import { useChat } from '../lib/chat';
import { conversationTitle } from '../lib/chatRules';
import { durationLabel, meetingDay, meetingEnd, meetingIsOn, meetingWhen, useMeetings } from '../lib/meetings';
import type { Conversation, Meeting, Profile } from '../lib/types';
import { calendarFile, dateInput, MAX_REPEATS, repeatDates, REPEATS, timeInput, type Repeat } from '../lib/when';
import { appUrl } from '../lib/appUrl';
import { GuestLink } from './calls/Guests';
import { saveText } from '../lib/desktop';
import { Avatar } from '../ui/Avatar';
import { Icon } from '../ui/Icon';
import { Modal } from './chat/Groups';
import { locale } from '../lib/i18n';

const DAY_MS = 864e5;
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
/** Monday of the week that contains d. */
const weekStart = (d: Date) => {
  const s = startOfDay(d);
  return new Date(s.getTime() - ((s.getDay() + 6) % 7) * DAY_MS);
};
const clock = (iso: string) => {
  const parts = new Date(iso).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' }).split(' ');
  return { t: parts[0], ap: parts[1] ?? '' };
};

/** Shared bits for the desktop and phone meeting screens. */
function useMeetingView() {
  const { me, people } = useAuth();
  const chat = useChat();
  const calls = useCalls();
  const meetings = useMeetings();
  const meId = me?.id ?? '';
  const conv = (id: string) => chat.conversations.find((c) => c.id === id);
  const where = (m: Meeting) => {
    const c = conv(m.conversationId);
    return c ? (c.kind === 'channel' ? '#' : '') + conversationTitle(c, meId, people) : '';
  };
  const join = (m: Meeting) => {
    const live = calls.liveIn(m.conversationId);
    void (live ? calls.join(live.id) : calls.start(m.conversationId));
  };
  return { me, meId, people, chat, calls, meetings, conv, where, join };
}

/** "45 min · Kofi, Daniel +3" */
function whoLine(m: Meeting, c: Conversation | undefined, meId: string, people: Profile[]): string {
  const others = (c?.memberIds ?? []).filter((id) => id !== meId).map((id) => people.find((p) => p.id === id)?.fullName.split(' ')[0]).filter(Boolean) as string[];
  const names = others.length > 2 ? `${others.slice(0, 2).join(', ')} +${others.length - 2}` : others.join(', ');
  return [durationLabel(m.durationMin), m.createdBy === meId ? 'You organise' : names].filter(Boolean).join(' · ');
}

/** The design's Meetings screen (d-meet): a day's meetings, a month calendar and this week's numbers. */
export function MeetingsPage({ onStartInstant, onOpenConversation }: { onStartInstant(): void; onOpenConversation(id: string): void }) {
  const v = useMeetingView();
  const now = useNow(30_000);
  const today = startOfDay(new Date(now));
  const [day, setDay] = useState(today);
  const [month, setMonth] = useState(new Date(today.getFullYear(), today.getMonth(), 1));
  const [sel, setSel] = useState<string | null>(null);
  const [editing, setEditing] = useState<Meeting | 'new' | null>(null);
  const active = v.meetings.meetings.filter((m) => !m.cancelledAt);
  const onDay = active.filter((m) => sameDay(new Date(m.startsAt), day));
  const upcoming = active.filter((m) => new Date(m.startsAt).getTime() >= day.getTime() + DAY_MS && new Date(m.startsAt).getTime() < day.getTime() + 8 * DAY_MS);
  const selected = v.meetings.meetings.find((m) => m.id === sel) ?? null;
  const isToday = sameDay(day, today);
  const dayName = day.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' });

  return (
    <>
      <main className="main meetings-page">
        <div className="top">
          <div>
            <h2><Icon name="cal" size={20} />Meetings</h2>
            <div className="sub">{dayName} · {onDay.length === 1 ? '1 meeting' : `${onDay.length} meetings`}{isToday ? ' today' : ''}</div>
          </div>
          <div className="sp" />
          <button type="button" className="btn btn-ghost" onClick={() => setEditing('new')}><Icon name="cal" size={16} />Schedule</button>
          <button type="button" className="btn btn-primary" onClick={onStartInstant}><Icon name="phone" size={16} />Start instant meeting</button>
        </div>
        <div className="mwrap">
          <div className="mcol" style={{ overflow: 'auto' }}>
            <h4>{isToday ? 'Today' : dayName}</h4>
            {onDay.length ? onDay.map((m) => <MeetingCard key={m.id} m={m} now={now} onDetails={() => setSel(m.id)} />) : (
              <div className="meet-empty">
                <p>No meetings {isToday ? 'today' : 'this day'}.</p>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing('new')}><Icon name="plus" size={14} />Schedule one</button>
              </div>
            )}
            {upcoming.length ? (
              <>
                <h4 style={{ marginTop: 18 }}>Coming up</h4>
                {upcoming.map((m) => <MeetingCard key={m.id} m={m} now={now} onDetails={() => setSel(m.id)} showDay />)}
              </>
            ) : null}
          </div>
          <div className="mcol">
            <MonthCalendar month={month} setMonth={setMonth} day={day} today={today} meetings={active}
              onPick={(d) => { setDay(d); setMonth(new Date(d.getFullYear(), d.getMonth(), 1)); }} />
            <WeekStats now={now} meetings={active} />
          </div>
        </div>
      </main>
      {selected ? <MeetingDetails m={selected} onClose={() => setSel(null)} onEdit={() => setEditing(selected)} onOpenChat={onOpenConversation} /> : null}
      {editing ? <ScheduleModal meeting={editing === 'new' ? null : editing} defaultDay={day} onClose={() => setEditing(null)} /> : null}
    </>
  );
}

function MeetingCard({ m, now, onDetails, showDay = false }: { m: Meeting; now: number; onDetails(): void; showDay?: boolean }) {
  const v = useMeetingView();
  const c = v.conv(m.conversationId);
  const live = meetingIsOn(m, now);
  const inIt = v.calls.current?.conversationId === m.conversationId;
  const { t, ap } = clock(m.startsAt);
  const members = (c?.memberIds ?? []).map((id) => v.people.find((p) => p.id === id)).filter(Boolean) as Profile[];
  return (
    <div className={`meet ${live ? 'live' : ''}`}>
      <div className="tm">
        {showDay ? <small>{new Date(m.startsAt).toLocaleDateString(locale, { weekday: 'short', day: 'numeric' })}</small> : null}
        <b>{t}</b><small>{ap}</small>
      </div>
      <div style={{ minWidth: 0 }}>
        <h5>{m.title}{m.seriesId ? <> <Icon name="repeat" size={13} /></> : null}</h5>
        <p><Icon name="clock" />{whoLine(m, c, v.meId, v.people)}</p>
        <div className="tags">
          <span><Icon name="phone" />Audio</span>
          {c?.allowScreenShare ? <span><Icon name="share" />Screen share</span> : null}
          {c?.allowFiles ? <span><Icon name="clip" />Files</span> : null}
          <span>{v.where(m)}</span>
          {m.createdBy === v.meId ? <span className="you">You organise</span> : null}
        </div>
      </div>
      <div className="r">
        {live ? <span className="livetag">LIVE</span> : null}
        <span className="stack" aria-label={`${members.length} people`}>{members.slice(0, 4).map((p) => <Avatar key={p.id} person={p} size={28} />)}</span>
        {live ? (
          <button type="button" className="btn btn-primary btn-sm" onClick={() => v.join(m)}><Icon name="phone" size={15} />{inIt ? 'Open call' : 'Join now'}</button>
        ) : (
          <button type="button" className="btn btn-ghost btn-sm" onClick={onDetails} aria-label={`Details: ${m.title}`}>Details</button>
        )}
      </div>
    </div>
  );
}

function MonthCalendar({ month, setMonth, day, today, meetings, onPick }: {
  month: Date; setMonth(d: Date): void; day: Date; today: Date; meetings: Meeting[]; onPick(d: Date): void;
}) {
  const first = weekStart(month);
  const cells = Array.from({ length: 42 }, (_, i) => new Date(first.getFullYear(), first.getMonth(), first.getDate() + i));
  // Drop a last row that is entirely next month.
  const shown = cells[35].getMonth() !== month.getMonth() ? cells.slice(0, 35) : cells;
  const busy = new Set(meetings.map((m) => startOfDay(new Date(m.startsAt)).getTime()));
  const title = month.toLocaleDateString(locale, { month: 'long', year: 'numeric' });
  const heads = Array.from({ length: 7 }, (_, i) => new Date(first.getTime() + i * DAY_MS).toLocaleDateString(locale, { weekday: 'narrow' }));
  return (
    <>
      <h4>{title}</h4>
      <div className="cal">
        <div className="ch2">
          <button type="button" className="icon-btn" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))} aria-label="Previous month"><Icon name="left" /></button>
          {title}
          <button type="button" className="icon-btn" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))} aria-label="Next month"><Icon name="right" /></button>
        </div>
        <div className="cgrid" role="grid" aria-label={title}>
          {heads.map((h, i) => <b key={i} aria-hidden="true">{h}</b>)}
          {shown.map((d) => {
            const cls = [d.getMonth() !== month.getMonth() ? 'o' : '', sameDay(d, day) ? 't' : '', busy.has(d.getTime()) ? 'e' : '', sameDay(d, today) ? 'now' : ''].join(' ');
            return (
              <button type="button" key={d.getTime()} className={cls} onClick={() => onPick(d)} aria-pressed={sameDay(d, day)}
                aria-label={`${d.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' })}${busy.has(d.getTime()) ? ', has meetings' : ''}`}>
                {d.getDate()}
              </button>
            );
          })}
        </div>
        {!sameDay(day, today) ? <button type="button" className="link-btn cal-today" onClick={() => onPick(today)}>Back to today</button> : null}
      </div>
    </>
  );
}

/** "This week": meetings, time in calls, files shared (Monday to now). */
function WeekStats({ now, meetings }: { now: number; meetings: Meeting[] }) {
  const { meId, calls, chat } = useMeetingView();
  const from = weekStart(new Date(now)).getTime();
  const to = from + 7 * DAY_MS;
  const inWeek = (iso: string) => { const t = new Date(iso).getTime(); return t >= from && t < to; };
  const count = meetings.filter((m) => inWeek(m.startsAt)).length;
  const ms = calls.calls.reduce((sum, c) => {
    const p = c.participants.find((x) => x.userId === meId && x.joinedAt);
    if (!p?.joinedAt || !inWeek(p.joinedAt)) return sum;
    return sum + (new Date(p.leftAt ?? c.endedAt ?? new Date(now).toISOString()).getTime() - new Date(p.joinedAt).getTime());
  }, 0);
  const hours = ms / 36e5;
  const files = Object.values(chat.messages).flat().filter((m) => !m.deletedAt && inWeek(m.createdAt)).reduce((n, m) => n + m.files.length, 0);
  const stats: [string, string][] = [
    [String(count), count === 1 ? 'Meeting' : 'Meetings'],
    [hours >= 1 ? `${hours.toFixed(1).replace(/\.0$/, '')}h` : `${Math.round(ms / 6e4)}m`, 'In calls'],
    [String(files), 'Files shared'],
  ];
  return (
    <div className="cal" style={{ marginTop: 14 }}>
      <b style={{ fontSize: 13.5 }}>This week</b>
      <div className="wstats">
        {stats.map(([a, b]) => <div key={b}><b>{a}</b><span>{b}</span></div>)}
      </div>
    </div>
  );
}

/** NEW: a meeting's details in the right panel, with join, edit and cancel. */
function MeetingDetails({ m, onClose, onEdit, onOpenChat }: { m: Meeting; onClose(): void; onEdit(): void; onOpenChat(id: string): void }) {
  const v = useMeetingView();
  const now = useNow(30_000);
  const c = v.conv(m.conversationId);
  const canEdit = !m.cancelledAt && (m.createdBy === v.meId || c?.roles[v.meId] === 'admin');
  const organiser = v.people.find((p) => p.id === m.createdBy);
  const past = meetingEnd(m) < now;
  const [confirm, setConfirm] = useState(false);
  const later = m.seriesId ? v.meetings.meetings.filter((x) => x.seriesId === m.seriesId && !x.cancelledAt && x.startsAt > m.startsAt) : [];
  /** This meeting, and the later ones of its series, as a file any calendar opens. */
  const toCalendar = () => void saveText(calendarFile([m, ...later], v.where(m), appUrl()), `${m.title.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'Meeting'}.ics`, 'text/calendar');
  return (
    <aside className="right" aria-label="Meeting details">
      <div className="rh">Meeting details <button type="button" className="icon-btn" onClick={onClose} aria-label="Close details"><Icon name="x" /></button></div>
      <div className="rsec">
        <h5 style={{ fontSize: 16, textTransform: 'none', letterSpacing: 0, color: 'var(--ink)' }}>{m.title}</h5>
        <p className="muted" style={{ fontSize: 13, marginTop: 4 }}>{meetingWhen(m.startsAt)} · {durationLabel(m.durationMin)}</p>
        <p className="muted" style={{ fontSize: 13 }}>In {v.where(m)}{organiser ? ` · organised by ${organiser.id === v.meId ? 'you' : organiser.fullName}` : ''}</p>
        {m.seriesId ? <p className="muted md-series"><Icon name="repeat" size={13} />Repeats · {later.length ? `${later.length} more after this, until ${meetingDay(later[later.length - 1].startsAt)}` : 'this is the last one'}</p> : null}
        {m.cancelledAt ? <p className="form-err" style={{ marginTop: 8 }}>Cancelled</p> : null}
        <div className="md-acts">
          {!m.cancelledAt && !past && c?.allowCalls ? (
            <button type="button" className="btn btn-primary btn-sm" onClick={() => v.join(m)}><Icon name="phone" size={15} />{meetingIsOn(m, now) ? 'Join now' : 'Start early'}</button>
          ) : null}
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => onOpenChat(m.conversationId)}><Icon name="msg" size={15} />Open chat</button>
          {!m.cancelledAt && !past ? <button type="button" className="btn btn-ghost btn-sm" onClick={toCalendar}><Icon name="cal" size={15} />Add to calendar</button> : null}
        </div>
      </div>
      {!m.cancelledAt && !past && c?.allowCalls ? <div className="rsec"><GuestLink key={m.id} target={{ meetingId: m.id }} /></div> : null}
      {m.agenda ? (
        <div className="rsec">
          <h5>Agenda</h5>
          <p style={{ fontSize: 13.5, whiteSpace: 'pre-wrap' }}>{m.agenda}</p>
        </div>
      ) : null}
      <div className="rsec" style={{ flex: 1, overflow: 'auto' }}>
        <h5>Invited · {c?.memberIds.length ?? 0}</h5>
        {(c?.memberIds ?? []).map((id) => {
          const p = v.people.find((x) => x.id === id);
          return p ? (
            <div className="mem" key={id}>
              <Avatar person={p} size={30} />
              <div><b>{p.fullName}{id === v.meId ? ' (you)' : ''}</b><small>{id === m.createdBy ? 'Organiser' : p.title ?? ''}</small></div>
            </div>
          ) : null;
        })}
      </div>
      {canEdit ? (
        <div className="rsec md-foot">
          {confirm ? (
            <>
              <span>{later.length ? 'Cancel for everyone: only this one, or the later ones too?' : 'Cancel this meeting for everyone?'}</span>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConfirm(false)}>Keep it</button>
              <button type="button" className="btn btn-danger btn-sm" onClick={() => void v.meetings.cancel(m.id).then((ok) => ok && setConfirm(false))}>{later.length ? 'Only this one' : 'Cancel meeting'}</button>
              {later.length ? <button type="button" className="btn btn-danger btn-sm" onClick={() => void v.meetings.cancelSeries(m.id).then((ok) => ok && setConfirm(false))}>This and {later.length} later</button> : null}
            </>
          ) : (
            <>
              <button type="button" className="btn btn-ghost btn-sm" onClick={onEdit}><Icon name="pen" size={15} />Edit</button>
              <button type="button" className="btn btn-ghost btn-sm danger-text" onClick={() => setConfirm(true)}><Icon name="x" size={15} />Cancel meeting</button>
            </>
          )}
        </div>
      ) : null}
    </aside>
  );
}

const DURATIONS = [15, 30, 45, 60, 90, 120, 180];

/** NEW: schedule a meeting, or edit one (same form). */
export function ScheduleModal({ meeting, defaultDay, defaultConversation, onClose }: {
  meeting: Meeting | null; defaultDay?: Date; defaultConversation?: string; onClose(): void;
}) {
  const v = useMeetingView();
  const rooms = useMemo(
    () => v.chat.conversations.filter((c) => c.allowCalls).map((c) => ({ id: c.id, label: (c.kind === 'channel' ? '#' : '') + conversationTitle(c, v.meId, v.people) })).sort((a, b) => a.label.localeCompare(b.label)),
    [v.chat.conversations, v.meId, v.people],
  );
  // Next half hour on the chosen day (or today).
  const start = useMemo(() => {
    if (meeting) return new Date(meeting.startsAt);
    const d = new Date();
    const next = new Date(Math.ceil(d.getTime() / (30 * 6e4)) * 30 * 6e4);
    if (defaultDay && !sameDay(defaultDay, d) && defaultDay.getTime() > d.getTime()) return new Date(defaultDay.getFullYear(), defaultDay.getMonth(), defaultDay.getDate(), 10, 0);
    return next;
  }, [meeting, defaultDay]);
  const [title, setTitle] = useState(meeting?.title ?? '');
  const [conv, setConv] = useState(meeting?.conversationId ?? defaultConversation ?? v.chat.activeId ?? rooms[0]?.id ?? '');
  const [date, setDate] = useState(dateInput(start));
  const [time, setTime] = useState(timeInput(start));
  const [duration, setDuration] = useState(meeting?.durationMin ?? 30);
  const [agenda, setAgenda] = useState(meeting?.agenda ?? '');
  const [how, setHow] = useState<Repeat>('none');
  const [until, setUntil] = useState(() => dateInput(new Date(start.getFullYear(), start.getMonth() + 3, start.getDate())));
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const dates = useMemo(() => {
    const first = new Date(`${date}T${time}`);
    const last = new Date(`${until}T00:00`);
    return how === 'none' || Number.isNaN(first.getTime()) || Number.isNaN(last.getTime()) ? [] : repeatDates(first, how, last);
  }, [date, time, until, how]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const when = new Date(`${date}T${time}`);
    if (!title.trim()) return setErr('Give the meeting a title.');
    if (!rooms.some((r) => r.id === conv)) return setErr('Pick where the meeting happens.');
    if (Number.isNaN(when.getTime())) return setErr('Pick a date and time.');
    if (when.getTime() < Date.now() - 5 * 6e4 && (!meeting || when.toISOString() !== meeting.startsAt)) return setErr('Pick a time in the future.');
    if (how !== 'none' && dates.length < 2) return setErr('Pick an end date after the second meeting.');
    if (dates.length > MAX_REPEATS) return setErr(`That is more than ${MAX_REPEATS} meetings. Pick an earlier end date.`);
    setBusy(true);
    v.meetings.clearError();
    const body = { title: title.trim(), agenda: agenda.trim(), startsAt: when.toISOString(), durationMin: duration };
    const ok = meeting ? await v.meetings.update(meeting.id, body) : !!(await v.meetings.schedule({ ...body, conversationId: conv, repeat: how === 'none' ? undefined : { starts: dates.map((d) => d.toISOString()), label: REPEATS.find(([k]) => k === how)![1] } }));
    setBusy(false);
    if (ok) onClose();
  };

  return (
    <Modal label={meeting ? 'Edit meeting' : 'Schedule a meeting'} onClose={onClose}>
      <form onSubmit={submit} noValidate>
        <div className="mh">
          <span className="gi"><Icon name="cal" size={24} /></span>
          <div><h3>{meeting ? 'Edit meeting' : 'Schedule a meeting'}</h3><p>Everyone in the chat is invited. At the time, join with one click.</p></div>
          <button type="button" className="icon-btn" style={{ marginLeft: 'auto' }} onClick={onClose} aria-label="Close"><Icon name="x" /></button>
        </div>
        <div className="mb">
          <div className="field">
            <label className="flabel" htmlFor="mt-title">Title</label>
            <div className={`inp ${err && !title.trim() ? 'bad' : ''}`}><input id="mt-title" value={title} maxLength={120} onChange={(e) => { setTitle(e.target.value); setErr(''); }} placeholder="Client review — Northwind" /></div>
          </div>
          <div className="field">
            <label className="flabel" htmlFor="mt-where">Where</label>
            <div className="inp">
              <select id="mt-where" value={conv} onChange={(e) => setConv(e.target.value)} disabled={!!meeting}>
                {rooms.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
              </select>
            </div>
          </div>
          <div className="field-row">
            <div className="field">
              <label className="flabel" htmlFor="mt-date">Date</label>
              <div className="inp"><input id="mt-date" type="date" value={date} onChange={(e) => { setDate(e.target.value); setErr(''); }} /></div>
            </div>
            <div className="field">
              <label className="flabel" htmlFor="mt-time">Time</label>
              <div className="inp"><input id="mt-time" type="time" value={time} step={300} onChange={(e) => { setTime(e.target.value); setErr(''); }} /></div>
            </div>
            <div className="field">
              <label className="flabel" htmlFor="mt-dur">Length</label>
              <div className="inp">
                <select id="mt-dur" value={duration} onChange={(e) => setDuration(Number(e.target.value))}>
                  {[...new Set([...DURATIONS, duration])].sort((a, b) => a - b).map((d) => <option key={d} value={d}>{durationLabel(d)}</option>)}
                </select>
              </div>
            </div>
          </div>
          {!meeting ? (
            <div className="field-row">
              <div className="field">
                <label className="flabel" htmlFor="mt-repeat">Repeat</label>
                <div className="inp">
                  <select id="mt-repeat" value={how} onChange={(e) => { setHow(e.target.value as Repeat); setErr(''); }}>
                    {REPEATS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                  </select>
                </div>
              </div>
              {how !== 'none' ? (
                <div className="field">
                  <label className="flabel" htmlFor="mt-until">Until</label>
                  <div className="inp"><input id="mt-until" type="date" value={until} min={date} onChange={(e) => { setUntil(e.target.value); setErr(''); }} /></div>
                  <p className="hint">{dates.length > MAX_REPEATS ? `More than ${MAX_REPEATS} meetings` : `${dates.length} meetings`}</p>
                </div>
              ) : null}
            </div>
          ) : meeting.seriesId ? <p className="hint">This changes only this date, not the others of the series.</p> : null}
          <div className="field">
            <label className="flabel" htmlFor="mt-agenda">Agenda (optional)</label>
            <div className="inp ta"><textarea id="mt-agenda" rows={3} maxLength={2000} value={agenda} onChange={(e) => setAgenda(e.target.value)} placeholder="What should people prepare?" /></div>
          </div>
          {err || v.meetings.error ? <p className="form-err" role="alert">{err || v.meetings.error}</p> : null}
        </div>
        <div className="mf">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={busy || !rooms.length}><Icon name="check" size={16} />{busy ? 'Saving…' : meeting ? 'Save changes' : 'Schedule'}</button>
        </div>
      </form>
    </Modal>
  );
}

/** NEW: the Meetings tab on phones. */
export function MobileMeetings({ onStartInstant, onOpenConversation }: { onStartInstant(): void; onOpenConversation(id: string): void }) {
  const v = useMeetingView();
  const now = useNow(30_000);
  const [editing, setEditing] = useState<Meeting | 'new' | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const today = startOfDay(new Date(now));
  const upcoming = v.meetings.meetings.filter((m) => !m.cancelledAt && meetingEnd(m) > now).slice(0, 30);
  const groups = new Map<string, Meeting[]>();
  for (const m of upcoming) {
    const d = startOfDay(new Date(m.startsAt));
    const key = sameDay(d, today) ? 'Today' : sameDay(d, new Date(today.getTime() + DAY_MS)) ? 'Tomorrow' : d.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'short' });
    groups.set(key, [...(groups.get(key) ?? []), m]);
  }
  const selected = v.meetings.meetings.find((m) => m.id === sel) ?? null;
  if (selected) {
    return (
      <div className="mob-meet-detail">
        <div className="mh2"><button type="button" className="round" onClick={() => setSel(null)} aria-label="Back"><Icon name="left" /></button><h1 style={{ fontSize: 20 }}>Meeting</h1></div>
        <MeetingDetails m={selected} onClose={() => setSel(null)} onEdit={() => setEditing(selected)} onOpenChat={onOpenConversation} />
        {editing ? <ScheduleModal meeting={editing === 'new' ? null : editing} onClose={() => setEditing(null)} /> : null}
      </div>
    );
  }
  return (
    <>
      <div className="mh2">
        <h1>Meetings</h1>
        <button type="button" className="round" onClick={() => setEditing('new')} aria-label="Schedule a meeting"><Icon name="plus" /></button>
        <button type="button" className="round acc" onClick={onStartInstant} aria-label="Start instant meeting"><Icon name="phone" /></button>
      </div>
      <div className="mob-list mob-meet">
        {upcoming.length ? [...groups].map(([k, list]) => (
          <section key={k}>
            <h4>{k}</h4>
            {list.map((m) => {
              const live = meetingIsOn(m, now);
              const { t, ap } = clock(m.startsAt);
              return (
                <div key={m.id} className={`mmeet ${live ? 'live' : ''}`}>
                  <button type="button" className="mmeet-b" onClick={() => setSel(m.id)}>
                    <span className="tm"><b>{t}</b><small>{ap}</small></span>
                    <span><b>{m.title}</b><small>{v.where(m)} · {durationLabel(m.durationMin)}</small></span>
                  </button>
                  {live ? <button type="button" className="btn btn-primary btn-sm" onClick={() => v.join(m)}>Join</button> : null}
                </div>
              );
            })}
          </section>
        )) : (
          <div className="meet-empty"><p>No upcoming meetings.</p><button type="button" className="btn btn-primary btn-sm" onClick={() => setEditing('new')}>Schedule one</button></div>
        )}
      </div>
      {editing ? <ScheduleModal meeting={editing === 'new' ? null : editing} onClose={() => setEditing(null)} /> : null}
    </>
  );
}
