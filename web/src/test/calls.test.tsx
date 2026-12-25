import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../App';
import { DEMO_PASSWORD } from '../lib/demoBackend';
import { DEMO_WORKSPACE_ID, createDemoChat, seedAccess } from '../lib/demoChat';
import { createDemoCalls } from '../lib/demoCalls';
import { callClock, callLength } from '../lib/calls';

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  window.location.hash = '#/login';
});
afterEach(cleanup);

const isAdmin = () => false;
const callsFor = (uid: string, opts = {}) => createDemoCalls(uid, createDemoChat(uid, DEMO_WORKSPACE_ID, seedAccess(isAdmin)), { answerMs: 20, ...opts });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('call helpers', () => {
  it('formats the live timer and call lengths', () => {
    const start = '2026-12-11T10:00:00Z';
    expect(callClock(start, Date.parse('2026-12-11T10:12:47Z'))).toBe('12:47');
    expect(callClock(start, Date.parse('2026-12-11T11:02:05Z'))).toBe('1:02:05');
    expect(callLength(start, '2026-12-11T10:00:20Z')).toBe('under a minute');
    expect(callLength(start, '2026-12-11T10:14:00Z')).toBe('14 min');
    expect(callLength(start, '2026-12-11T11:05:00Z')).toBe('1 h 5 min');
  });
});

describe('demo call rules match the database rules', () => {
  it('rings the other person in a DM, and they answer', async () => {
    const calls = callsFor('u-sn');
    const id = await calls.startCall('d-dm');
    let c = (await calls.listCalls()).find((x) => x.id === id)!;
    expect(c.participants.find((p) => p.userId === 'u-dm')?.state).toBe('ringing');
    await wait(60);
    c = (await calls.listCalls()).find((x) => x.id === id)!;
    expect(c.participants.find((p) => p.userId === 'u-dm')?.state).toBe('joined');
  });

  it('keeps one live call per conversation', async () => {
    const calls = callsFor('u-sn');
    expect(await calls.startCall('c-launch')).toBe('call-huddle'); // joins the huddle already live there
  });

  it('only lets members of the conversation call', async () => {
    await expect(callsFor('u-ka').startCall('d-dm')).rejects.toThrow(/member/i);
  });

  it('refuses calls where calls are turned off', async () => {
    const chat = createDemoChat('u-sn', DEMO_WORKSPACE_ID, seedAccess(isAdmin));
    const g = await chat.createGroup({ name: 'Quiet', isPrivate: true, memberIds: ['u-ao'], allowCalls: false, allowScreenShare: false, allowFiles: true });
    await expect(createDemoCalls('u-sn', chat).startCall(g.id)).rejects.toThrow(/turned off/);
  });

  it('ends a DM call when you hang up and files it in history', async () => {
    const calls = callsFor('u-sn');
    const id = await calls.startCall('d-ao');
    await calls.leaveCall(id);
    const c = (await calls.listCalls()).find((x) => x.id === id)!;
    expect(c.endedAt).not.toBeNull();
    expect(JSON.parse(localStorage.getItem('parley.demo.calls.v1')!).calls.some((x: { id: string }) => x.id === id)).toBe(true);
  });

  it('keeps notes private and shares them to the call chat on request', async () => {
    const chat = createDemoChat('u-sn', DEMO_WORKSPACE_ID, seedAccess(isAdmin));
    const calls = createDemoCalls('u-sn', chat);
    const id = await calls.startCall('c-launch');
    const n = await calls.saveNote(id, null, 'First draft');
    const n2 = await calls.saveNote(id, n.id, 'Owner: Priya');
    expect(n2.id).toBe(n.id);
    expect(n2.sharedMessageId).toBeNull();
    // Someone else's notes stay hidden.
    expect(await createDemoCalls('u-ao', createDemoChat('u-ao', DEMO_WORKSPACE_ID, seedAccess(isAdmin))).listNotes(id)).toEqual([]);
    await expect(createDemoCalls('u-ao', createDemoChat('u-ao', DEMO_WORKSPACE_ID, seedAccess(isAdmin))).saveNote(id, n.id, 'hacked')).rejects.toThrow();
    const mid = await calls.shareNote(n.id);
    const msgs = await chat.listMessages('c-launch');
    expect(msgs.find((m) => m.id === mid)?.body).toContain('Owner: Priya');
    expect((await calls.listNotes(id))[0].sharedMessageId).toBe(mid);
  });

  it('rings people you add, and only members of the conversation', async () => {
    const calls = callsFor('u-sn');
    const id = await calls.startCall('g-lead'); // members: Scotty, Daniel, Kofi
    await calls.ring(id, ['u-pn', 'u-ka']);
    const c = (await calls.listCalls()).find((x) => x.id === id)!;
    expect(c.participants.some((p) => p.userId === 'u-pn')).toBe(false);
    expect(['ringing', 'joined']).toContain(c.participants.find((p) => p.userId === 'u-ka')?.state);
  });

  it('shows an incoming call, and declining ends a DM call', async () => {
    const calls = callsFor('u-sn', { incomingAfterMs: 10 });
    let changed = 0;
    const stop = calls.subscribe(() => changed++);
    await wait(40);
    const ringing = (await calls.listCalls()).find((c) => !c.endedAt && c.participants.some((p) => p.userId === 'u-sn' && p.state === 'ringing'));
    expect(ringing?.conversationId).toBe('d-dm');
    expect(changed).toBeGreaterThan(0);
    await calls.declineCall(ringing!.id);
    const after = (await calls.listCalls()).find((c) => c.id === ringing!.id)!;
    expect(after.endedAt).not.toBeNull();
    expect(after.participants.find((p) => p.userId === 'u-sn')?.state).toBe('declined');
    stop();
  });
});

async function signedIn() {
  const user = userEvent.setup();
  render(<App />);
  await user.type(await screen.findByLabelText('Work email'), 'scotty@acme.com');
  await user.type(screen.getByLabelText('Password'), DEMO_PASSWORD);
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
  await screen.findByRole('main', { name: '#product-launch' }, { timeout: 2000 });
  return user;
}

describe('call screen', () => {
  it('joins the live huddle, mutes, takes a note, shares it and hangs up', async () => {
    const user = await signedIn();
    await user.click(await screen.findByRole('button', { name: /Join huddle · 5/ }));
    const stage = await screen.findByRole('main', { name: 'Call: #product-launch huddle' });
    // Header: name, live timer, connection quality.
    expect(within(stage).getByRole('timer', { name: 'Call length' })).toHaveTextContent(/\d+:\d\d/);
    expect(await within(stage).findByText('Excellent connection')).toBeInTheDocument();
    // Six tiles: five people plus you.
    expect(within(stage).getAllByRole('listitem')).toHaveLength(6);
    expect(within(stage).getByRole('listitem', { name: /Daniel Mensah, muted/ })).toBeInTheDocument();
    // Mute.
    const controls = within(stage).getByRole('toolbar', { name: 'Call controls' });
    await user.click(within(controls).getByRole('button', { name: 'Mute' }));
    expect(within(controls).getByRole('button', { name: 'Unmute' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(stage).getByRole('listitem', { name: /Scotty N\. \(you\), muted/ })).toBeInTheDocument();
    // Raise your hand, react, and lower the hand again.
    await user.click(within(controls).getByRole('button', { name: 'Raise hand' }));
    expect(within(stage).getByRole('listitem', { name: /Scotty N\. \(you\).*hand up/ })).toBeInTheDocument();
    await user.click(within(controls).getByRole('button', { name: 'React' }));
    await user.click(within(controls).getByRole('button', { name: 'React with 👏' }));
    expect(within(stage).getByText('👏')).toBeInTheDocument();
    await user.click(within(controls).getByRole('button', { name: 'Lower hand' }));
    expect(within(stage).queryByRole('listitem', { name: /hand up/ })).not.toBeInTheDocument();
    // Notes autosave with a timestamp, private until shared.
    await user.click(within(controls).getByRole('button', { name: 'Notes' }));
    const notes = await screen.findByRole('complementary', { name: 'Call notes' });
    expect(within(notes).getByText(/Only you can see your notes/)).toBeInTheDocument();
    await user.type(within(notes).getByRole('textbox'), 'Priya drafts the onboarding email');
    await within(notes).findByText('Saved', {}, { timeout: 3000 });
    await user.click(within(notes).getByRole('button', { name: 'Share to call chat' }));
    await within(notes).findByText('Shared to chat');
    // The shared note shows in the call chat.
    await user.click(within(controls).getByRole('button', { name: 'Chat' }));
    const callChat = await screen.findByRole('complementary', { name: 'Call chat' });
    expect(await within(callChat).findByText(/Priya drafts the onboarding email/)).toBeInTheDocument();
    // Hang up: back to the calls page, the huddle carries on without you.
    await user.click(within(controls).getByRole('button', { name: 'End call' }));
    await waitFor(() => expect(screen.queryByRole('main', { name: /^Call:/ })).not.toBeInTheDocument());
    // Your notes from the call show once it's over.
    const after = await screen.findByRole('dialog', { name: 'Your notes from the call' }, { timeout: 3000 });
    expect(within(after).getByText('Priya drafts the onboarding email')).toBeInTheDocument();
    await user.click(within(after).getByRole('button', { name: 'Done' }));
    expect(await screen.findByRole('region', { name: 'Live now' })).toBeInTheDocument();
  }, 30_000);

  it('saves a note typed just before hanging up', async () => {
    const user = await signedIn();
    await user.click(await screen.findByRole('button', { name: /Join huddle · 5/ }));
    const stage = await screen.findByRole('main', { name: 'Call: #product-launch huddle' });
    const controls = within(stage).getByRole('toolbar', { name: 'Call controls' });
    await user.click(within(controls).getByRole('button', { name: 'Notes' }));
    const notes = await screen.findByRole('complementary', { name: 'Call notes' });
    await user.type(within(notes).getByRole('textbox'), 'Last thing');
    await user.click(within(controls).getByRole('button', { name: 'End call' })); // before the autosave
    const after = await screen.findByRole('dialog', { name: 'Your notes from the call' }, { timeout: 3000 });
    expect(within(after).getByText('Last thing')).toBeInTheDocument();
  }, 30_000);

  it('deletes a call from history and clears history', async () => {
    const user = await signedIn();
    await user.click(screen.getAllByRole('button', { name: 'Calls' })[0]);
    const before = screen.getAllByRole('button', { name: /Delete .* from call history/ }).length;
    expect(before).toBeGreaterThan(1);
    await user.click(screen.getAllByRole('button', { name: /Delete .* from call history/ })[0]);
    await waitFor(() => expect(screen.getAllByRole('button', { name: /Delete .* from call history/ })).toHaveLength(before - 1));
    const confirm = window.confirm;
    window.confirm = () => true;
    await user.click(screen.getAllByRole('button', { name: 'Clear history' })[0]);
    window.confirm = confirm;
    await waitFor(() => expect(screen.queryAllByRole('button', { name: /Delete .* from call history/ })).toHaveLength(0));
    expect(screen.getAllByText('No calls yet. Start one from a chat with the phone button.').length).toBeGreaterThan(0);
  }, 30_000);

  it('calls someone from a DM; they answer and the call shows in history', async () => {
    const user = await signedIn();
    await user.click(screen.getAllByRole('button', { name: /^Daniel Mensah/ })[0]);
    await user.click((await screen.findAllByRole('button', { name: 'Call' }))[0]);
    const stage = await screen.findByRole('main', { name: 'Call: Daniel Mensah' });
    expect(within(stage).getByRole('listitem', { name: /Daniel Mensah, ringing/ })).toBeInTheDocument();
    await within(stage).findByRole('listitem', { name: /^Daniel Mensah, muted$|^Daniel Mensah$/ }, { timeout: 4000 });
    // No members to ring in a DM: only people from outside can be added, by link.
    await user.click(within(stage).getByRole('button', { name: 'Add people' }));
    const add = await screen.findByRole('dialog', { name: 'Add people to the call' });
    expect(within(add).getByRole('button', { name: 'Copy guest link' })).toBeTruthy();
    expect(within(add).queryByRole('button', { name: /^Ring/ })).toBeNull();
    await user.click(within(add).getAllByRole('button', { name: 'Close' })[0]);
    await user.click(within(stage).getByRole('button', { name: 'End call' }));
    expect(await screen.findAllByRole('button', { name: /Daniel Mensah, Outgoing/ })).not.toHaveLength(0);
  }, 15_000);

  it('shows call history with missed calls and your notes', async () => {
    const user = await signedIn();
    await user.click(screen.getAllByRole('button', { name: 'Calls' })[0]);
    await user.click(await screen.findByRole('tab', { name: 'Missed' }));
    expect(screen.getAllByRole('button', { name: /Amara Okafor, Missed/ }).length).toBeGreaterThan(0);
    await user.click(screen.getByRole('tab', { name: 'All calls' }));
    await user.click(screen.getAllByRole('button', { name: /Q1 Launch Squad huddle, Incoming/ })[0]);
    const details = await screen.findByRole('complementary', { name: 'Call details' });
    expect(await within(details).findByText(/Daniel sends the final numbers by Friday/)).toBeInTheDocument();
    expect(within(details).getByText('Declined')).toBeInTheDocument();
  });
});
