/** Times and dates people pick: "send later", reminders and repeating meetings. */
import type { Meeting } from './types';

const pad = (n: number) => String(n).padStart(2, '0');
export const dateInput = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const timeInput = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

/** Quick choices, on the person's own clock. */
export function quickTimes(now = new Date()): { label: string; at: Date }[] {
  const day = (n: number, h: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + n, h, 0);
  const toMonday = (8 - now.getDay()) % 7 || 7;
  const out = [{ label: 'In 1 hour', at: new Date(now.getTime() + 36e5) }];
  if (now.getHours() < 16) out.push({ label: 'This evening', at: day(0, 18) });
  out.push({ label: 'Tomorrow morning', at: day(1, 9) });
  if (toMonday > 1) out.push({ label: 'Monday morning', at: day(toMonday, 9) });
  return out;
}

export type Repeat = 'none' | 'weekdays' | 'weekly' | 'biweekly' | 'monthly';
export const REPEATS: [Repeat, string][] = [
  ['none', 'Does not repeat'],
  ['weekdays', 'Every weekday (Monday to Friday)'],
  ['weekly', 'Every week'],
  ['biweekly', 'Every 2 weeks'],
  ['monthly', 'Every month'],
];
export const MAX_REPEATS = 60;

/**
 * The dates of a repeating meeting, the first included, up to and including the last day.
 * Each keeps the same time on the wall clock, also when summer time starts or ends. "Every
 * month" keeps the day of the month; in a shorter month it's that month's last day.
 */
export function repeatDates(first: Date, how: Repeat, lastDay: Date): Date[] {
  if (how === 'none') return [first];
  const end = new Date(lastDay.getFullYear(), lastDay.getMonth(), lastDay.getDate(), 23, 59, 59).getTime();
  const [y, m, d, h, min] = [first.getFullYear(), first.getMonth(), first.getDate(), first.getHours(), first.getMinutes()];
  const out = [first];
  for (let i = 1; out.length <= MAX_REPEATS && i < 1000; i += 1) {
    const at = how === 'monthly'
      ? new Date(y, m + i, Math.min(d, new Date(y, m + i + 1, 0).getDate()), h, min)
      : new Date(y, m, d + i * (how === 'weekly' ? 7 : how === 'biweekly' ? 14 : 1), h, min);
    if (at.getTime() > end) break;
    if (how === 'weekdays' && (at.getDay() === 0 || at.getDay() === 6)) continue;
    out.push(at);
  }
  return out;
}

// ---------------------------------------------------------------- Calendar files

const utc = (t: number) => new Date(t).toISOString().replace(/[-:]|\.\d{3}/g, '');
const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
/** Lines longer than 75 bytes continue on the next one, as the calendar format asks. */
function fold(line: string): string {
  const out: string[] = [];
  let cur = '';
  let size = 0;
  for (const ch of line) {
    const n = new TextEncoder().encode(ch).length;
    if (size + n > 74) {
      out.push(cur);
      cur = ' ';
      size = 1;
    }
    cur += ch;
    size += n;
  }
  return [...out, cur].join('\r\n');
}

/** A calendar file (.ics) that Outlook, Google Calendar and Apple Calendar open. */
export function calendarFile(meetings: Meeting[], where: string, link: string, now = Date.now()): string {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//EA Meet//Meetings//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
  for (const m of meetings) {
    const start = new Date(m.startsAt).getTime();
    lines.push(
      'BEGIN:VEVENT', `UID:${m.id}@ea-meet`, `DTSTAMP:${utc(now)}`, `DTSTART:${utc(start)}`, `DTEND:${utc(start + m.durationMin * 6e4)}`,
      `SUMMARY:${esc(m.title)}`, `LOCATION:${esc(`EA Meet, ${where}`)}`, `DESCRIPTION:${esc([m.agenda, `Join in EA Meet: ${link}`].filter(Boolean).join('\n\n'))}`, `URL:${link}`,
      'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(m.title)}`, 'TRIGGER:-PT10M', 'END:VALARM', 'END:VEVENT',
    );
  }
  return `${[...lines, 'END:VCALENDAR'].map(fold).join('\r\n')}\r\n`;
}
