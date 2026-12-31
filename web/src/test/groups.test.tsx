import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../App';
import { DEMO_PASSWORD } from '../lib/demoBackend';
import { DEMO_WORKSPACE_ID, createDemoChat, seedAccess } from '../lib/demoChat';

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  window.location.hash = '#/login';
});
afterEach(cleanup);

async function signedIn() {
  const user = userEvent.setup();
  render(<App />);
  await user.type(await screen.findByLabelText('Work email'), 'scotty@acme.com');
  await user.type(screen.getByLabelText('Password'), DEMO_PASSWORD);
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
  await screen.findByRole('main', { name: '#product-launch' }, { timeout: 2000 });
  return user;
}

describe('demo group rules match the database rules', () => {
  const admin = () => true;
  const notAdmin = () => false;

  it('makes the creator admin and adds the chosen people', async () => {
    const amara = createDemoChat('u-ao', DEMO_WORKSPACE_ID, seedAccess(notAdmin));
    const g = await amara.createGroup({ name: '  Ops crew ', isPrivate: true, memberIds: ['u-ka'], allowCalls: true, allowScreenShare: false, allowFiles: true });
    expect(g.kind).toBe('group');
    expect(g.name).toBe('Ops crew');
    expect(g.memberIds).toEqual(['u-ao', 'u-ka']);
    expect(g.roles).toEqual({ 'u-ao': 'admin', 'u-ka': 'member' });
    expect(g.allowScreenShare).toBe(false);
    await expect(amara.createGroup({ name: 'x'.repeat(41), isPrivate: true, memberIds: [], allowCalls: true, allowScreenShare: true, allowFiles: true })).rejects.toThrow();
  });

  it('only lets workspace admins create channels', async () => {
    await expect(createDemoChat('u-ao', DEMO_WORKSPACE_ID, seedAccess(notAdmin)).createChannel('ops', false)).rejects.toThrow(/admins/);
    const c = await createDemoChat('u-sn', DEMO_WORKSPACE_ID, seedAccess(admin)).createChannel('Ops', false);
    expect(c.name).toBe('ops');
    expect(c.memberIds.length).toBe(6);
  });

  it('lets anyone join public groups but not private ones', async () => {
    const pat = createDemoChat('u-pn', DEMO_WORKSPACE_ID, seedAccess(notAdmin));
    const browse = await pat.browse();
    expect(browse.map((b) => b.conversation.name)).toContain('Brand Studio');
    expect(browse.map((b) => b.conversation.name)).not.toContain('Leadership Circle');
    expect((await pat.join('g-brand')).memberIds).toContain('u-pn');
    await expect(pat.join('g-lead')).rejects.toThrow();
  });

  it('only lets group admins manage members, and keeps one admin', async () => {
    const kofi = createDemoChat('u-ka', DEMO_WORKSPACE_ID, seedAccess(notAdmin));
    await expect(kofi.addMembers('g-q1', ['u-pn'])).rejects.toThrow(/admins/);
    const amara = createDemoChat('u-ao', DEMO_WORKSPACE_ID, seedAccess(notAdmin));
    await amara.addMembers('g-q1', ['u-pn']);
    await amara.setRole('g-q1', 'u-ka', 'admin');
    await amara.removeMember('g-q1', 'u-pn');
    await amara.setRole('g-q1', 'u-ka', 'member');
    await expect(amara.setRole('g-q1', 'u-ao', 'member')).rejects.toThrow(/at least one admin/);
    const list = await createDemoChat('u-ao', DEMO_WORKSPACE_ID, seedAccess(notAdmin)).listConversations();
    expect(list.find((c) => c.id === 'g-q1')?.memberIds).not.toContain('u-pn');
  });

  it('hands admin on when the last admin leaves, and nobody leaves #general', async () => {
    const lina = createDemoChat('u-lf', DEMO_WORKSPACE_ID, seedAccess(notAdmin));
    await lina.leave('g-brand');
    const amara = createDemoChat('u-ao', DEMO_WORKSPACE_ID, seedAccess(notAdmin));
    expect((await amara.listConversations()).find((c) => c.id === 'g-brand')?.roles['u-ao']).toBe('admin');
    await expect(amara.leave('c-general')).rejects.toThrow();
  });

  it('enforces admins-only posting, but allows thread replies', async () => {
    const amara = createDemoChat('u-ao', DEMO_WORKSPACE_ID, seedAccess(notAdmin));
    await amara.updateConversation('g-q1', { posting: 'admins' });
    const kofi = createDemoChat('u-ka', DEMO_WORKSPACE_ID, seedAccess(notAdmin));
    await expect(kofi.sendMessage('g-q1', 'hi')).rejects.toThrow(/admins/);
    const top = (await kofi.listMessages('g-q1')).find((m) => !m.parentId)!;
    await expect(kofi.sendMessage('g-q1', 'reply', top.id)).resolves.toBeTruthy();
    await expect(amara.sendMessage('g-q1', 'announcement')).resolves.toBeTruthy();
  });
});

describe('groups UI', () => {
  it('shows the seeded groups in the sidebar', async () => {
    await signedIn();
    const groups = screen.getByRole('navigation', { name: 'Groups' });
    expect(within(groups).getByRole('button', { name: /Leadership Circle/ })).toBeInTheDocument();
    expect(within(groups).getByRole('button', { name: /Q1 Launch Squad/ })).toBeInTheDocument();
    expect(within(groups).queryByRole('button', { name: /Brand Studio/ })).toBeNull();
  });

  it('creates a group with members and opens it', async () => {
    const user = await signedIn();
    await user.click(screen.getAllByRole('button', { name: 'New group' })[0]);
    const dialog = screen.getByRole('dialog', { name: 'Create a new group' });
    await user.type(within(dialog).getByLabelText('Group name'), 'Field Team');
    await user.click(within(dialog).getByRole('radio', { name: /Public/ }));
    await user.click(within(dialog).getByRole('checkbox', { name: /Amara Okafor/ }));
    await user.click(within(dialog).getByRole('switch', { name: /Screen sharing/ }));
    await user.click(within(dialog).getByRole('button', { name: /Create group/ }));
    const main = await screen.findByRole('main', { name: 'Field Team' });
    expect(within(main).getByText(/Public group/)).toBeInTheDocument();
    expect(within(main).queryByRole('button', { name: /Share screen/ })).toBeNull();
    expect(within(screen.getByRole('navigation', { name: 'Groups' })).getByRole('button', { name: /Field Team/ })).toBeInTheDocument();
  });

  it('asks for a group name', async () => {
    const user = await signedIn();
    await user.click(screen.getAllByRole('button', { name: 'New group' })[0]);
    const dialog = screen.getByRole('dialog', { name: 'Create a new group' });
    await user.click(within(dialog).getByRole('button', { name: /Create group/ }));
    expect(within(dialog).getByText('Give the group a name.')).toBeInTheDocument();
  });

  it('browses and joins a public group', async () => {
    const user = await signedIn();
    await user.click(screen.getByRole('button', { name: 'Browse or create channels' }));
    const dialog = screen.getByRole('dialog', { name: 'Browse channels and groups' });
    await user.click(await within(dialog).findByRole('button', { name: 'Join Brand Studio' }));
    expect(await screen.findByRole('main', { name: 'Brand Studio' })).toBeInTheDocument();
  });

  it('lets a group admin add people and leave', async () => {
    const user = await signedIn();
    await user.click(within(screen.getByRole('navigation', { name: 'Groups' })).getByRole('button', { name: /Leadership Circle/ }));
    const main = await screen.findByRole('main', { name: 'Leadership Circle' });
    if (!screen.queryByRole('complementary', { name: 'Group details' })) await user.click(within(main).getByRole('button', { name: 'Group details' }));
    const panel = screen.getByRole('complementary', { name: 'Group details' });
    await user.click(within(panel).getByRole('button', { name: '+ Add people' }));
    await user.click(within(panel).getByRole('checkbox', { name: /Léa Fontaine/ }));
    await user.click(within(panel).getByRole('button', { name: /^Add 1/ }));
    expect(await within(panel).findByText(/Members · 4/)).toBeInTheDocument();
    await user.click(within(panel).getByRole('button', { name: /Leave group/ }));
    await user.click(within(panel).getByRole('button', { name: 'Leave' }));
    expect(within(screen.getByRole('navigation', { name: 'Groups' })).queryByRole('button', { name: /Leadership Circle/ })).toBeNull();
  });
});
