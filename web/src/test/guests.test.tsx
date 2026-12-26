import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../App';
import { DEMO_PASSWORD } from '../lib/demoBackend';

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const slow = { timeout: 6000 };

describe('joining a call by link', () => {
  it('a guest types a name, waits, and joins without an account', async () => {
    window.location.hash = '#/call/demo';
    const user = userEvent.setup();
    render(<App />);
    expect(await screen.findByText(/Amara Okafor from Acme Advisory invites you to a call/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Ask to join' }));
    expect(screen.getByText('Type your name first.')).toBeTruthy();
    await user.type(screen.getByLabelText('Your name'), 'Grace Mbarga');
    await user.click(screen.getByRole('button', { name: 'Ask to join' }));
    expect(await screen.findByRole('heading', { name: 'Asking to join…' })).toBeTruthy();
    const people = await screen.findByRole('list', { name: 'People in the call' }, slow);
    await waitFor(() => expect(within(people).getByRole('listitem', { name: /Grace Mbarga \(you\)/ })).toBeTruthy(), slow);
    expect(within(people).getByRole('listitem', { name: /Amara Okafor/ })).toBeTruthy();
    // Only the call: no chat, notes or people to add.
    for (const name of ['Chat', 'Notes', 'Add people']) expect(screen.queryByRole('button', { name })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Mute' }));
    expect(screen.getByRole('button', { name: 'Unmute' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Leave' }));
    expect(await screen.findByRole('heading', { name: 'You left the call' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Join again' })).toBeTruthy();
  }, 15_000);

  it('says so when a link no longer works', async () => {
    window.location.hash = '#/call/old';
    render(<App />);
    expect(await screen.findByText(/doesn’t work any more/)).toBeTruthy();
    expect(screen.queryByLabelText('Your name')).toBeNull();
  });

  it('a member makes a link, lets the guest in, and can remove them', async () => {
    window.location.hash = '#/login';
    const user = userEvent.setup();
    const copied = vi.spyOn(navigator.clipboard, 'writeText');
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<App />);
    await user.type(await screen.findByLabelText(/email/i), 'scotty@acme.com');
    await user.type(screen.getByLabelText(/^password/i), DEMO_PASSWORD);
    await user.click(screen.getByRole('button', { name: /^sign in$/i }));
    await user.click((await screen.findAllByRole('button', { name: /product-launch/ }, slow))[0]);
    await user.click((await screen.findAllByRole('button', { name: /join huddle/i }, slow))[0]);
    await user.click((await screen.findAllByRole('button', { name: 'Add people' }, slow))[0]);
    const box = await screen.findByRole('dialog', { name: 'Add people to the call' });
    await user.click(within(box).getByRole('button', { name: 'Copy guest link' }));
    await waitFor(() => expect(copied).toHaveBeenCalledWith(expect.stringMatching(/#\/call\/demo$/)));
    expect((within(box).getByLabelText('Guest link') as HTMLInputElement).value).toMatch(/#\/call\/demo$/);
    await user.click(within(box).getAllByRole('button', { name: 'Close' })[0]);
    // Grace asks to join: nobody hears her before someone says yes.
    await user.click(await screen.findByRole('button', { name: 'Let Grace Mbarga in' }, slow));
    await waitFor(() => expect(screen.getAllByRole('listitem', { name: /Grace Mbarga, guest/ }).length).toBeGreaterThan(0), slow);
    expect(screen.queryByRole('button', { name: 'Let Grace Mbarga in' })).toBeNull();
    await user.click(screen.getAllByRole('button', { name: 'Remove Grace Mbarga from the call' })[0]);
    await waitFor(() => expect(screen.queryAllByRole('listitem', { name: /Grace Mbarga/ })).toHaveLength(0), slow);
  }, 25_000);
});
