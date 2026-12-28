import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../App';
import { DEMO_PASSWORD } from '../lib/demoBackend';
import { DEMO_WORKSPACE_ID, createDemoChat, seedAccess } from '../lib/demoChat';
import { createDemoMeetings } from '../lib/demoMeetings';
import { durationLabel, meetingIsOn } from '../lib/meetings';
import { mentionsMe, shouldAlert } from '../lib/notify';
import { getPrefs, resetPrefs, setPrefs } from '../lib/prefs';
import type { Conversation, Message, Profile } from '../lib/types';

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  resetPrefs();
  window.location.hash = '#/login';
});
afterEach(cleanup);

const meetingsFor = (uid: string) => {
  const chat = createDemoChat(uid, DEMO_WORKSPACE_ID, seedAccess(() => uid === 'u-sn'));
  return { chat, meetings: createDemoMeetings(uid, chat) };
};
const tomorrow = () => new Date(Date.now() + 864e5).toISOString();

describe('demo meeting rules match the database rules', () => {
  it('schedules in your conversations only, and posts nothing it should not', async () => {
    const { meetings } = meetingsFor('u-sn');
    const id = await meetings.schedule({ conversationId: 'd-dm', title: ' Budget ', agenda: '', startsAt: tomorrow(), durationMin: 30 });
    const m = (await meetings.list()).find((x) => x.id === id)!;
    expect(m.title).toBe('Budget');
    expect(m.createdBy).toBe('u-sn');
    // Brand Studio is a group Scotty isn't in.
    await expect(meetings.schedule({ conversationId: 'g-brand', title: 'x', agenda: '', startsAt: tomorrow(), durationMin: 30 })).rejects.toThrow(/Not a member/);
    await expect(meetings.schedule({ conversationId: 'd-dm', title: 'Old', agenda: '', startsAt: '2020-01-01T10:00:00Z', durationMin: 30 })).rejects.toThrow(/future/);
    await expect(meetings.schedule({ conversationId: 'd-dm', title: '', agenda: '', startsAt: tomorrow(), durationMin: 30 })).rejects.toThrow(/title/);
    await expect(meetings.schedule({ conversationId: 'd-dm', title: 'Long', agenda: '', startsAt: tomorrow(), durationMin: 900 })).rejects.toThrow(/8 hours/);
  });

  it('refuses meetings where calls are off', async () => {
    const { chat, meetings } = meetingsFor('u-sn');
    const g = await chat.createGroup({ name: 'Quiet', isPrivate: true, memberIds: ['u-ao'], allowCalls: false, allowScreenShare: false, allowFiles: true });
    await expect(meetings.schedule({ conversationId: g.id, title: 'x', agenda: '', startsAt: tomorrow(), durationMin: 30 })).rejects.toThrow(/Calls are turned off/);
  });

  it('lets only the organiser or an admin change or cancel', async () => {
    const amara = meetingsFor('u-ao').meetings;
    // Daniel organised the finance sync; Amara isn't in #finance-ops at all.
    expect((await amara.list()).some((m) => m.id === 'mt-finance')).toBe(false);
    // Kofi organised the client review in #client-success, where Scotty is the admin.
    const kofi = meetingsFor('u-ka').meetings;
    const priya = meetingsFor('u-pn').meetings;
    await expect(priya.update('mt-client', { title: 'Hacked', agenda: '', startsAt: tomorrow(), durationMin: 30 })).rejects.toThrow(/organiser or an admin/);
    await kofi.update('mt-client', { title: 'Client review — moved', agenda: '', startsAt: tomorrow(), durationMin: 60 });
    const scotty = meetingsFor('u-sn').meetings;
    await scotty.cancel('mt-client'); // channel admin
    const m = (await scotty.list()).find((x) => x.id === 'mt-client')!;
    expect(m.title).toBe('Client review — moved');
    expect(m.cancelledAt).not.toBeNull();
  });

  it('knows when a meeting is on', () => {
    const now = Date.parse('2026-12-11T15:00:00Z');
    const m = { id: 'x', conversationId: 'c', title: 't', agenda: '', createdBy: 'u', cancelledAt: null, seriesId: null, durationMin: 30 };
    expect(meetingIsOn({ ...m, startsAt: '2026-12-11T15:03:00Z' }, now)).toBe(true); // 5 minutes early counts
    expect(meetingIsOn({ ...m, startsAt: '2026-12-11T15:10:00Z' }, now)).toBe(false);
    expect(meetingIsOn({ ...m, startsAt: '2026-12-11T14:00:00Z' }, now)).toBe(false);
    expect(meetingIsOn({ ...m, startsAt: '2026-12-11T14:45:00Z', cancelledAt: 'x' }, now)).toBe(false);
    expect(durationLabel(45)).toBe('45 min');
    expect(durationLabel(90)).toBe('1 h 30 min');
  });
});

describe('alerts', () => {
  const me = { id: 'u-sn', fullName: 'Scotty N.' } as Profile;
  const conv = (kind: Conversation['kind'], mutedBy: string[] = []) => ({ id: 'c', kind, mutedBy } as unknown as Conversation);
  const msg = (body: string, authorId = 'u-ao') => ({ id: 'm', body, authorId, deletedAt: null } as Message);

  it('spots @mentions by first name', () => {
    expect(mentionsMe('thanks @Scotty!', me)).toBe(true);
    expect(mentionsMe('thanks @scotty', me)).toBe(true);
    expect(mentionsMe('@everyone standup now', me)).toBe(true);
    expect(mentionsMe('@Scottish weather', me)).toBe(false);
    expect(mentionsMe('Scotty said hi', me)).toBe(false);
  });

  it('follows the alert setting and muted chats', () => {
    expect(shouldAlert(msg('hello'), conv('channel'), me, 'mentions')).toBe(false);
    expect(shouldAlert(msg('hello @Scotty'), conv('channel'), me, 'mentions')).toBe(true);
    expect(shouldAlert(msg('hello'), conv('dm'), me, 'mentions')).toBe(true);
    expect(shouldAlert(msg('hello'), conv('channel'), me, 'all')).toBe(true);
    expect(shouldAlert(msg('hello @Scotty'), conv('channel', ['u-sn']), me, 'all')).toBe(false);
    expect(shouldAlert(msg('hello'), conv('dm'), me, 'none')).toBe(false);
    expect(shouldAlert(msg('my own', 'u-sn'), conv('dm'), me, 'all')).toBe(false);
  });
});

describe('settings on this device', () => {
  it('saves and applies text size and reduced motion', () => {
    expect(getPrefs().notify).toBe('mentions');
    setPrefs({ textSize: 'large', reduceMotion: true });
    expect(document.documentElement.style.getPropertyValue('--app-zoom')).toBe('1.1');
    expect(document.documentElement.classList.contains('reduce-motion')).toBe(true);
    expect(JSON.parse(localStorage.getItem('parley.prefs.v1')!).textSize).toBe('large');
  });
});

async function signIn() {
  const user = userEvent.setup();
  render(<App />);
  await user.type(await screen.findByLabelText('Work email'), 'scotty@acme.com');
  await user.type(screen.getByLabelText('Password'), DEMO_PASSWORD);
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
  await screen.findByRole('main', { name: '#product-launch' }, { timeout: 3000 });
  const rail = screen.getAllByRole('navigation', { name: 'Main' })[0];
  return { user, rail };
}

describe('screens', () => {
  it('schedules a meeting from the Meetings screen', async () => {
    const { user, rail } = await signIn();
    await user.click(within(rail).getByRole('button', { name: /Meetings/ }));
    expect((await screen.findAllByRole('heading', { name: 'Meetings' })).length).toBeGreaterThan(0);
    const page = document.querySelector<HTMLElement>('.meetings-page')!;
    await user.click(within(page).getByRole('button', { name: 'Schedule' }));
    const dialog = await screen.findByRole('dialog', { name: 'Schedule a meeting' });
    await user.type(within(dialog).getByLabelText('Title'), 'Budget check-in');
    await user.selectOptions(within(dialog).getByLabelText('Where'), 'd-dm');
    const d = new Date(Date.now() + 864e5);
    const pad = (n: number) => String(n).padStart(2, '0');
    await user.clear(within(dialog).getByLabelText('Date'));
    await user.type(within(dialog).getByLabelText('Date'), `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`);
    await user.click(within(dialog).getByRole('button', { name: 'Schedule' }));
    expect(await within(page).findByText('Budget check-in')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('opens Settings from the rail and changes things', async () => {
    const { user, rail } = await signIn();
    await user.click(within(rail).getByRole('button', { name: 'Settings' }));
    const nav = await screen.findByRole('navigation', { name: 'Settings sections' });
    await user.click(within(nav).getByRole('button', { name: /Appearance/ }));
    await user.click(screen.getByRole('radio', { name: /Larger/ }));
    expect(getPrefs().textSize).toBe('larger');
    await user.click(within(nav).getByRole('button', { name: /Notifications/ }));
    await user.click(screen.getByRole('switch', { name: /Play sounds for new/ }));
    expect(getPrefs().sounds).toBe(false);
    await user.click(screen.getByRole('switch', { name: /during calls/ }));
    expect(getPrefs().callSounds).toBe(false);
    // Workspace: Scotty is the admin, so he can make Amara an admin and invite people.
    await user.click(within(nav).getByRole('button', { name: /Workspace/ }));
    await user.selectOptions(await screen.findByLabelText('Role for Amara Okafor'), 'admin');
    expect(await screen.findByText(/Amara Okafor is now an admin of/)).toBeInTheDocument();
    await user.type(screen.getByLabelText('Email to invite'), 'kofi@acme.com');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByText(/already in this workspace/)).toBeInTheDocument();
    await user.clear(screen.getByLabelText('Email to invite'));
    await user.type(screen.getByLabelText('Email to invite'), 'new.person@acme.com');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByText(/Invite sent to new.person@acme.com/)).toBeInTheDocument();
  });

  it('lets the owner create, name and switch workspaces', async () => {
    const { user, rail } = await signIn();
    // The rail's logo is the workspace's first letter until a picture is added.
    await user.click(within(rail).getByRole('button', { name: /Workspace: Acme Advisory/ }));
    const pop = await screen.findByRole('dialog', { name: 'Workspaces' });
    await user.click(within(pop).getByRole('button', { name: /New workspace/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Create a workspace' });
    await user.type(within(dialog).getByLabelText('Workspace name'), 'Elite Advisors Ghana');
    await user.click(within(dialog).getByRole('button', { name: 'Create workspace' }));
    // The new workspace opens with only #general, and only Scotty in it.
    expect(await screen.findByRole('main', { name: '#general' }, { timeout: 3000 })).toBeInTheDocument();
    const side = screen.getAllByRole('complementary', { name: 'Workspace navigation' })[0];
    expect(within(side).getByText('Elite Advisors Ghana')).toBeInTheDocument();
    expect(within(side).queryByText('product-launch')).not.toBeInTheDocument();
    // Add Amara, who already has an account; she's added straight away.
    const rail2 = screen.getAllByRole('navigation', { name: 'Main' })[0];
    await user.click(within(rail2).getByRole('button', { name: /Workspace: Elite Advisors Ghana/ }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Workspaces' })).getByRole('button', { name: /Workspace settings/ }));
    await user.type(await screen.findByLabelText('Email to invite'), 'amara@acme.com');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByText(/amara@acme.com is now in/)).toBeInTheDocument();
    expect(await screen.findByLabelText('Role for Amara Okafor')).toBeInTheDocument();
    // Rename it.
    await user.clear(screen.getByLabelText('Workspace name'));
    await user.type(screen.getByLabelText('Workspace name'), 'EA Ghana');
    await user.click(screen.getByRole('button', { name: 'Rename' }));
    expect(await screen.findByText(/now called EA Ghana/)).toBeInTheDocument();
    // Switch back.
    await user.click(within(rail2).getByRole('button', { name: /Workspace: EA Ghana/ }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Workspaces' })).getByRole('button', { name: /Acme Advisory/ }));
    const side2 = await screen.findAllByRole('complementary', { name: 'Workspace navigation' });
    expect(await within(side2[0]).findByText('product-launch')).toBeInTheDocument();
  });

  it('does not let a member create workspaces', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.type(await screen.findByLabelText('Work email'), 'amara@acme.com');
    await user.type(screen.getByLabelText('Password'), DEMO_PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    const rail = (await screen.findAllByRole('navigation', { name: 'Main' }, { timeout: 3000 }))[0];
    await user.click(within(rail).getByRole('button', { name: /Workspace:/ }));
    const pop = await screen.findByRole('dialog', { name: 'Workspaces' });
    expect(within(pop).queryByRole('button', { name: /New workspace/ })).not.toBeInTheDocument();
  });

  it('shows Home and the notifications list', async () => {
    const { user, rail } = await signIn();
    await user.click(within(rail).getByRole('button', { name: /Home/ }));
    expect(await screen.findByRole('heading', { name: /Good (morning|afternoon|evening), Scotty/ })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Unread' })).toBeInTheDocument();
    await user.click(within(rail).getByRole('button', { name: /Notifications/ }));
    const pop = await screen.findByRole('dialog', { name: 'Notifications' });
    expect(within(pop).getByText(/Missed call from Amara Okafor/)).toBeInTheDocument();
  });

  it('calls someone from their profile', async () => {
    const { user } = await signIn();
    // Open the DM with Daniel, show his profile, then press Call.
    await user.click(screen.getAllByRole('button', { name: /^Daniel Mensah,/ })[0]);
    await user.click(await screen.findByRole('button', { name: 'Profile' }));
    const panel = await screen.findByRole('complementary', { name: /Daniel Mensah profile/ });
    await user.click(within(panel).getByRole('button', { name: 'Call' }));
    expect(await screen.findByRole('main', { name: /Call: Daniel Mensah/ }, { timeout: 4000 })).toBeInTheDocument();
  });
});
