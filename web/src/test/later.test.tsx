import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../App';
import { DEMO_PASSWORD } from '../lib/demoBackend';
import { calendarFile, quickTimes, repeatDates } from '../lib/when';
import type { Meeting } from '../lib/types';

/** Repeating meetings, calendar files, send later, saved messages and reminders. */
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  window.location.hash = '#/login';
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const ymd = (d: Date) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;

describe('repeating dates', () => {
  it('repeats weekly, every two weeks and on weekdays up to the last day', () => {
    const first = new Date(2027, 0, 4, 9, 30); // a Monday
    expect(repeatDates(first, 'weekly', new Date(2027, 0, 25)).map(ymd)).toEqual(['2027-1-4', '2027-1-11', '2027-1-18', '2027-1-25']);
    expect(repeatDates(first, 'biweekly', new Date(2027, 1, 1)).map(ymd)).toEqual(['2027-1-4', '2027-1-18', '2027-2-1']);
    expect(repeatDates(first, 'weekdays', new Date(2027, 0, 12)).map((d) => d.getDate())).toEqual([4, 5, 6, 7, 8, 11, 12]);
    expect(repeatDates(first, 'none', new Date(2028, 0, 1))).toHaveLength(1);
  });
  it('keeps the clock time all year, and the end of the month', () => {
    const all = repeatDates(new Date(2027, 0, 31, 9, 0), 'monthly', new Date(2027, 11, 31));
    expect(all.slice(0, 4).map(ymd)).toEqual(['2027-1-31', '2027-2-28', '2027-3-31', '2027-4-30']);
    expect(all.every((d) => d.getHours() === 9)).toBe(true);
  });
  it('stops counting just past the most allowed', () => {
    expect(repeatDates(new Date(2027, 0, 4), 'weekdays', new Date(2029, 0, 1))).toHaveLength(61);
  });
  it('offers only future times', () => {
    for (const now of [new Date(2027, 0, 3, 8), new Date(2027, 0, 4, 17), new Date(2027, 0, 8, 23, 59)]) {
      for (const q of quickTimes(now)) expect(q.at.getTime()).toBeGreaterThan(now.getTime());
    }
  });
});

it('writes a calendar file other calendars can open', () => {
  const m: Meeting = { id: 'm1', conversationId: 'c', title: 'Budget; part 1, now', agenda: `Line one\n${'long é '.repeat(30)}`, startsAt: '2027-01-04T08:30:00.000Z', durationMin: 45, createdBy: 'u', cancelledAt: null, seriesId: null };
  const file = calendarFile([m, { ...m, id: 'm2', startsAt: '2027-01-11T08:30:00.000Z' }], '#finance', 'https://meet.example/', Date.UTC(2026, 11, 25));
  expect(file).toContain('DTSTART:20270104T083000Z\r\nDTEND:20270104T091500Z\r\n');
  expect(file).toContain('SUMMARY:Budget\\; part 1\\, now');
  expect(file.match(/BEGIN:VEVENT/g)).toHaveLength(2);
  expect(file.split('\r\n').every((l) => new TextEncoder().encode(l).length <= 75)).toBe(true);
  expect(file.replace(/\r\n /g, '')).toContain(`DESCRIPTION:Line one\\n${'long é '.repeat(30)}`.trimEnd());
});

async function signIn() {
  const user = userEvent.setup();
  render(<App />);
  await user.type(await screen.findByLabelText('Work email'), 'scotty@acme.com');
  await user.type(screen.getByLabelText('Password'), DEMO_PASSWORD);
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
  const chat = await screen.findByRole('main', { name: '#product-launch' }, { timeout: 3000 });
  return { user, chat, rail: screen.getAllByRole('navigation', { name: 'Main' })[0] };
}

describe('screens', () => {
  it('schedules a repeating meeting and cancels the later dates', async () => {
    const { user, rail } = await signIn();
    await user.click(within(rail).getByRole('button', { name: /Meetings/ }));
    const page = await waitFor(() => document.querySelector<HTMLElement>('.meetings-page')!);
    await user.click(within(page).getByRole('button', { name: 'Schedule' }));
    const dialog = await screen.findByRole('dialog', { name: 'Schedule a meeting' });
    await user.type(within(dialog).getByLabelText('Title'), 'Standup');
    await user.selectOptions(within(dialog).getByLabelText('Where'), 'd-dm');
    const day = new Date(Date.now() + 864e5);
    const input = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const set = async (label: string, d: Date) => {
      await user.clear(within(dialog).getByLabelText(label));
      await user.type(within(dialog).getByLabelText(label), input(d));
    };
    await set('Date', day);
    await user.selectOptions(within(dialog).getByLabelText('Repeat'), 'weekly');
    await set('Until', new Date(day.getTime() + 21 * 864e5 + 36e5));
    expect(within(dialog).getByText('4 meetings')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Schedule' }));
    await user.click(await within(page).findByRole('button', { name: 'Details: Standup' }));
    const panel = await screen.findByRole('complementary', { name: 'Meeting details' });
    expect(within(panel).getByText(/Repeats · 3 more after this/)).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'Add to calendar' })).toBeInTheDocument();
    await user.click(within(panel).getByRole('button', { name: 'Cancel meeting' }));
    await user.click(within(panel).getByRole('button', { name: 'This and 3 later' }));
    await waitFor(() => expect(within(page).queryByText('Standup')).not.toBeInTheDocument());
  });

  it('sends a message later, and shows it waiting', async () => {
    const { user, chat } = await signIn();
    const later = within(chat).getByRole('button', { name: 'Send later' });
    expect(later).toBeDisabled();
    await user.type(within(chat).getByRole('textbox', { name: 'Message #product-launch' }), 'Morning all');
    await user.click(later);
    await user.click(within(await screen.findByRole('dialog', { name: 'Send later' })).getByRole('button', { name: /Tomorrow morning/ }));
    await user.click(await within(chat).findByRole('button', { name: /Message waiting/ }));
    const list = await screen.findByRole('dialog', { name: 'Saved and scheduled' });
    expect(within(list).getByText('Morning all')).toBeInTheDocument();
    expect(within(chat).getByRole('textbox', { name: 'Message #product-launch' })).toHaveValue('');
    expect(within(chat).getByRole('log')).not.toHaveTextContent('Morning all');
    await user.click(within(list).getByRole('button', { name: 'Send now' }));
    await waitFor(() => expect(within(chat).getByRole('log')).toHaveTextContent('Morning all'));
    await waitFor(() => expect(within(chat).queryByRole('button', { name: /waiting/ })).not.toBeInTheDocument());
  });

  it('posts a waiting message when its time comes', async () => {
    const { chat } = await signIn();
    localStorage.setItem('parley.demo.later.u-sn', JSON.stringify({ scheduled: [{ id: 'x', conversationId: 'c-launch', body: 'Right on time', sendAt: new Date(Date.now() + 300).toISOString(), error: null }], saved: [] }));
    await waitFor(() => expect(within(chat).getByRole('log')).toHaveTextContent('Right on time'), { timeout: 4000 });
  });

  it('saves a message with a reminder, which then shows in the bell', async () => {
    const { user, chat, rail } = await signIn();
    const first = within(chat).getAllByRole('article')[0];
    const text = first.querySelector('p')!.textContent!.slice(0, 20);
    await user.click(within(first).getByRole('button', { name: 'More actions' }));
    await user.click(within(first).getByRole('menuitem', { name: 'Remind me' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Remind me' })).getByRole('button', { name: /In 1 hour/ }));
    await user.click(await screen.findByRole('button', { name: 'Saved and scheduled messages' }, { timeout: 2000 }).catch(() => screen.getAllByRole('button', { name: 'Saved and scheduled messages' })[0]));
    const list = await screen.findByRole('dialog', { name: 'Saved and scheduled' });
    expect(within(list).getByText(/Reminds you/)).toBeInTheDocument();
    await user.click(within(list).getByRole('button', { name: 'Close' }));
    // Two hours on, the reminder is due.
    const real = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(real + 2 * 36e5);
    await user.click(within(rail).getByRole('button', { name: /Home/ }));
    await user.click(within(rail).getByRole('button', { name: /Notifications/ }));
    const pop = await screen.findByRole('dialog', { name: 'Notifications' });
    await waitFor(() => expect(within(pop).getByText(/Reminder: message from/)).toBeInTheDocument());
    expect(pop.textContent).toContain(text.slice(0, 10));
    clock.mockRestore();
  });
});
