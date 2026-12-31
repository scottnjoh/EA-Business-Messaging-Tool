import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import en from '../manual/en.json';
import fr from '../manual/fr.json';
import { ConsoleApp } from '../console/ConsoleApp';
import { attention, demoClientAction, resetDemoClients, type ConsoleOverview } from '../lib/consoleClients';
import { DEMO_PASSWORD } from '../lib/demoBackend';
import { closeProblem, forgetBadCall, noteCall, reportProblem } from '../lib/problems';
import type { ProblemReport } from '../lib/types';
import { ManualPage, type ManualChapter } from '../screens/Manual';

/** The pictures that exist, as the build sees them. */
const pictures = Object.keys(import.meta.glob('/public/manual/*/*.webp'));
import { BadCall, ReportProblem } from '../screens/ReportProblem';

beforeEach(() => { sessionStorage.clear(); resetDemoClients(); window.location.hash = ''; });
afterEach(() => { act(() => { closeProblem(); forgetBadCall(); }); cleanup(); vi.restoreAllMocks(); });

describe('Report a problem', () => {
  it('asks what it is about and what happened, then sends it with the technical details', async () => {
    const user = userEvent.setup();
    const send = vi.fn(async (_: ProblemReport) => {});
    render(<ReportProblem send={send} />);
    expect(screen.queryByRole('dialog')).toBeNull();
    act(() => reportProblem({ call: 'line: lost 20%' }));
    const box = await screen.findByRole('dialog', { name: 'Report a problem' });

    await user.click(within(box).getByRole('button', { name: 'Send report' }));
    expect(within(box).getByRole('alert').textContent).toBe('Choose what it is about.');
    await user.click(within(box).getByLabelText('I can’t hear, or nobody hears me'));
    await user.click(within(box).getByRole('button', { name: 'Send report' }));
    expect(within(box).getByRole('alert').textContent).toBe('Write in a few words what happened.');
    expect(send).not.toHaveBeenCalled();

    await user.type(within(box).getByLabelText('What happened?'), 'Paul could not hear me.');
    await user.click(within(box).getByRole('button', { name: 'Send report' }));
    expect(send).toHaveBeenCalledTimes(1);
    const sent = send.mock.calls[0][0];
    expect(sent).toMatchObject({ topic: 'sound', words: 'Paul could not hear me.' });
    expect(sent.details).toMatch(/This call:\nline: lost 20%/);
    expect(sent.details).not.toMatch(/Paul/);
    expect(await within(box).findByText('Thank you, your report was sent.')).toBeInTheDocument();
    await user.click(within(box).getAllByRole('button', { name: 'Close' })[1]);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('leaves the technical details out when asked, and says so when it can’t be sent', async () => {
    const user = userEvent.setup();
    const send = vi.fn<(r: ProblemReport) => Promise<void>>().mockRejectedValueOnce(new Error('You already sent several reports. Wait an hour and try again.')).mockResolvedValue();
    render(<ReportProblem send={send} />);
    act(() => reportProblem({ topic: 'call' }));
    const box = await screen.findByRole('dialog');
    expect(within(box).getByLabelText('A call doesn’t connect or drops')).toBeChecked();
    await user.type(within(box).getByLabelText('What happened?'), 'It never rang.');
    await user.click(within(box).getByLabelText(/Send technical details too/));
    await user.click(within(box).getByRole('button', { name: 'Send report' }));
    expect((await within(box).findByRole('alert')).textContent).toMatch(/Wait an hour/);
    await user.click(within(box).getByRole('button', { name: 'Send report' }));
    expect(send.mock.calls[1][0]).toEqual({ topic: 'call', words: 'It never rang.', details: '' });
  });

  it('offers it by itself after a call that went badly, and only then', async () => {
    const user = userEvent.setup();
    render(<><BadCall /><ReportProblem send={async () => {}} /></>);
    act(() => noteCall({ seconds: 600, failed: 0, cut: 0, rough: 20 }));
    expect(screen.queryByRole('complementary')).toBeNull(); // a short rough patch in a long call
    act(() => noteCall({ seconds: 120, failed: 0, cut: 8, rough: 0 }));
    const card = screen.getByRole('complementary', { name: 'Your last call had problems' });
    await user.click(within(card).getByRole('button', { name: 'Report the problem' }));
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(within(await screen.findByRole('dialog')).getByLabelText('A call doesn’t connect or drops')).toBeChecked();
    act(() => { closeProblem(); noteCall({ seconds: 30, failed: 1, cut: 0, rough: 0 }); });
    await user.click(screen.getByRole('button', { name: 'Not now' }));
    expect(screen.queryByRole('complementary')).toBeNull();
  });
});

describe('User manual', () => {
  it('lists its chapters, opens one with its picture and steps, and finds a word', async () => {
    const user = userEvent.setup();
    render(<><ManualPage /><ReportProblem send={async () => {}} /></>);
    const list = await screen.findByRole('navigation', { name: 'Chapters' });
    expect(await within(list).findByRole('button', { name: 'Find your way around' })).toHaveAttribute('aria-current', 'page');
    expect(within(list).getAllByRole('button').length).toBe(en.chapters.length + 1);

    await user.click(within(list).getByRole('button', { name: 'Invite a client to a call' }));
    expect(screen.getByRole('heading', { level: 3, name: 'Invite a client to a call' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'The window with the guest link' })).toHaveAttribute('src', './manual/en/guest.webp');
    expect(screen.getByText('Copy guest link').tagName).toBe('B');
    await user.click(screen.getByRole('button', { name: 'Next: Show your screen' }));
    expect(screen.getByRole('heading', { level: 3, name: 'Show your screen' })).toBeInTheDocument();

    await user.type(within(list).getByRole('searchbox'), 'two-step');
    expect(within(list).getAllByRole('button').map((b) => b.textContent)).toEqual(['Your account and password', 'Report a problem']);
    await user.clear(within(list).getByRole('searchbox'));
    await user.type(within(list).getByRole('searchbox'), 'zzzz');
    expect(within(list).getByText(/Nothing found/)).toBeInTheDocument();
    await user.click(within(list).getByRole('button', { name: 'Report a problem' }));
    expect(await screen.findByRole('dialog', { name: 'Report a problem' })).toBeInTheDocument();
  });

  it('on a phone shows the chapters first, then one chapter', async () => {
    const user = userEvent.setup();
    const back = vi.fn();
    render(<ManualPage mobile onBack={back} />);
    await user.click(await screen.findByRole('button', { name: 'Make and answer calls' }));
    expect(screen.getByRole('heading', { name: 'Make and answer calls' })).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Chapters' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Back to the chapters' }));
    expect(screen.getByRole('navigation', { name: 'Chapters' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(back).toHaveBeenCalled();
  });

  it('says the same in French, part for part, and has every picture in both languages', () => {
    expect(fr.chapters.map((c) => c.id)).toEqual(en.chapters.map((c) => c.id));
    en.chapters.forEach((c, i) => {
      const f = fr.chapters[i];
      expect(f.icon, c.id).toBe(c.icon);
      expect(f.title).not.toBe(c.title);
      expect(Boolean(f.tip), c.id).toBe(Boolean(c.tip));
      const shape = (x: ManualChapter) => x.parts.map((p) => [p.pic, p.phone, (p.steps ?? []).length, (p.points ?? []).length]);
      expect(shape(f as ManualChapter), c.id).toEqual(shape(c as ManualChapter));
      for (const p of (c as ManualChapter).parts) if (p.pic) for (const l of ['en', 'fr']) expect(pictures, `${l}/${p.pic}`).toContain(`/public/manual/${l}/${p.pic}.webp`);
    });
    // No English button name left between the French words, and no unfinished placeholder.
    expect(JSON.stringify(fr)).not.toMatch(/\{[A-Z]|Report a problem|Send report/);
  });
});

describe('Reports in the console', () => {
  it('shows what people reported, with their words and a way to mark it dealt with', async () => {
    const user = userEvent.setup();
    const api = await import('../console/api').then((m) => m.clientsApi);
    const done = vi.spyOn(api, 'reportDone');
    render(<ConsoleApp />);
    await user.type(await screen.findByLabelText('Email'), 'scotty@acme.com');
    await user.type(screen.getByLabelText('Password'), DEMO_PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText(/Someone reported a problem/)).toBeInTheDocument();
    await user.click(await screen.findByRole('link', { name: 'Agents' }));
    const reports = await screen.findByRole('region', { name: 'Reported by people' });
    expect(within(reports).getByText(/Paul couldn’t hear me in this morning’s call/)).toBeInTheDocument();
    expect(within(reports).getByText(/Sound · Nadège Mballa/)).toBeInTheDocument();
    expect(within(reports).getByText(/Mr Etoa \(guest\)/)).toBeInTheDocument();
    expect(within(reports).getByRole('link', { name: 'nadege@mbalmayo.example' })).toHaveAttribute('href', expect.stringMatching(/^mailto:nadege@mbalmayo\.example\?subject=/));
    await user.click(within(reports).getByRole('button', { name: 'Dealt with' }));
    expect(done).toHaveBeenCalledWith('r1', true);
    expect(within(reports).getAllByRole('button', { name: 'Open again' }).length).toBe(2);
  });

  it('asks for attention on the overview while a report is open', async () => {
    const o = await demoClientAction('overview', {}) as ConsoleOverview;
    expect(attention({ ...o, reports: 3 }, null).find((a) => a.id === 'reports')).toMatchObject({ level: 'high', page: 'agents', text: '3 people reported a problem. Read them under Agents.' });
    expect(attention({ ...o, reports: 0 }, null).find((a) => a.id === 'reports')).toBeUndefined();
  });
});
