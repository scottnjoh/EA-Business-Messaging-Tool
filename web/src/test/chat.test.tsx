import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../App';
import { DEMO_PASSWORD } from '../lib/demoBackend';
import { createDemoChat } from '../lib/demoChat';
import { conversationTitle, dayLabel, normaliseBody, seenBy, threadIndex, unreadCount } from '../lib/chatRules';
import { RichText } from '../ui/RichText';
import type { Conversation, Message } from '../lib/types';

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
  const main = await screen.findByRole('main', { name: '#product-launch' }, { timeout: 2000 });
  return { user, main };
}

describe('chat rules', () => {
  const m = (id: string, authorId: string, createdAt: string, parentId: string | null = null): Message => ({
    id, conversationId: 'c', authorId, parentId, body: 'x', createdAt, editedAt: null, deletedAt: null, reactions: {}, files: [],
  });
  const c: Conversation = { id: 'c', workspaceId: 'w', kind: 'channel', name: 'general', topic: null, isPrivate: false, memberIds: ['a', 'b'], pinnedMessageId: null, lastReadAt: { a: '2026-01-01T10:00:00Z', b: '2026-01-01T12:00:00Z' }, roles: {}, mutedBy: [], allowCalls: true, allowScreenShare: true, allowFiles: true, posting: 'everyone' };

  it('counts unread top-level messages from others only', () => {
    const list = [m('1', 'b', '2026-01-01T09:00:00Z'), m('2', 'b', '2026-01-01T11:00:00Z'), m('3', 'a', '2026-01-01T11:30:00Z'), m('4', 'b', '2026-01-01T11:40:00Z', '2')];
    expect(unreadCount(c, list, 'a')).toBe(1);
  });
  it('works out who has seen a message', () => {
    expect(seenBy(c, m('x', 'a', '2026-01-01T11:00:00Z'))).toEqual(['b']);
    expect(seenBy(c, m('y', 'a', '2026-01-01T13:00:00Z'))).toEqual([]);
  });
  it('groups thread replies', () => {
    const idx = threadIndex([m('1', 'a', 't1'), m('2', 'b', 't2', '1'), m('3', 'a', 't3', '1')]);
    expect(idx.get('1')?.map((x) => x.id)).toEqual(['2', '3']);
  });
  it('names DMs after the other person', () => {
    const dm = { ...c, kind: 'dm' as const, name: '' };
    expect(conversationTitle(dm, 'a', [{ id: 'b', fullName: 'Bea', email: '', title: null, department: null, avatarUrl: null, color: 0, statusText: null, role: 'member' }])).toBe('Bea');
  });
  it('normalises message text and labels days', () => {
    expect(normaliseBody('  hi\n\n\n\nthere  ')).toBe('hi\n\nthere');
    expect(dayLabel(new Date().toISOString())).toBe('Today');
  });
});

describe('message formatting', () => {
  it('renders marks as elements and never as HTML', () => {
    const { container } = render(<RichText text={'**bold** _it_ `code` @Amara <img src=x onerror=alert(1)> https://ex.com/a'} names={['Amara Okafor']} />);
    expect(container.querySelector('b')?.textContent).toBe('bold');
    expect(container.querySelector('i')?.textContent).toBe('it');
    expect(container.querySelector('code')?.textContent).toBe('code');
    expect(container.querySelector('.mention')?.textContent).toBe('@Amara');
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('a')?.getAttribute('rel')).toContain('noopener');
  });
  it('only links http(s) URLs', () => {
    const { container } = render(<RichText text="javascript:alert(1)" />);
    expect(container.querySelector('a')).toBeNull();
  });
});

describe('demo chat rules match the database rules', () => {
  it('blocks non-members and other people’s edits', async () => {
    const lea = createDemoChat('u-lf');
    await expect(lea.listMessages('c-finance')).rejects.toThrow(/not a member/);
    await expect(lea.editMessage('m1', 'hacked')).rejects.toThrow(/your own/);
    await expect(lea.deleteMessage('m1')).rejects.toThrow(/your own/);
    const hits = await lea.search('pricing');
    expect(hits.every((h) => h.conversationId !== 'c-finance')).toBe(true);
  });
  it('rejects empty and over-long messages', async () => {
    const me = createDemoChat('u-sn');
    await expect(me.sendMessage('c-general', '   ')).rejects.toThrow(/empty/);
    await expect(me.sendMessage('c-general', 'x'.repeat(4001))).rejects.toThrow(/4000/);
  });
  it('reuses one DM per pair', async () => {
    const me = createDemoChat('u-sn');
    const a = await me.openDm('u-ka');
    const b = await me.openDm('u-ka');
    expect(a.id).toBe(b.id);
  });
});

describe('chat UI', () => {
  it('sends, edits, reacts to and deletes a message', async () => {
    const { user, main } = await signedIn();
    await user.type(within(main).getByLabelText('Message #product-launch'), 'Hello team{Enter}');
    const msg = await within(main).findByText('Hello team');
    const article = msg.closest('article')!;

    await user.click(within(article).getByRole('button', { name: 'More actions' }));
    await user.click(within(article).getByRole('menuitem', { name: 'Edit' }));
    const edit = within(article).getByLabelText('Edit message');
    await user.clear(edit);
    await user.type(edit, 'Hello everyone{Enter}');
    expect(await within(main).findByText('Hello everyone')).toBeInTheDocument();
    expect(within(article).getByText(/edited/)).toBeInTheDocument();

    await user.click(within(article).getAllByRole('button', { name: 'Add reaction' })[0]);
    await user.click(within(article).getByRole('menuitem', { name: '🎉' }));
    expect(within(article).getByRole('button', { name: /🎉 1/ })).toHaveAttribute('aria-pressed', 'true');

    await user.click(within(article).getByRole('button', { name: 'More actions' }));
    await user.click(within(article).getByRole('menuitem', { name: 'Delete' }));
    await user.click(within(article).getByRole('button', { name: 'Delete' }));
    expect(await within(main).findByText('This message was deleted.')).toBeInTheDocument();
  });

  it('forwards a message and offers copy link only when there is a link', async () => {
    const { user, main } = await signedIn();
    await user.type(within(main).getByLabelText('Message #product-launch'), 'Zebra plan https://example.com/plan{Enter}');
    const article = (await within(main).findByText(/Zebra plan/)).closest('article')!;
    await user.click(within(article).getByRole('button', { name: 'More actions' }));
    expect(within(article).getByRole('menuitem', { name: 'Copy link' })).toBeInTheDocument();
    expect(within(article).getByRole('menuitem', { name: 'Copy message' })).toBeInTheDocument();
    await user.click(within(article).getByRole('menuitem', { name: 'Forward' }));
    const dialog = await screen.findByRole('dialog', { name: 'Forward message' });
    await user.click(within(dialog).getByRole('button', { name: /#general/ }));
    expect(screen.queryByRole('dialog', { name: 'Forward message' })).not.toBeInTheDocument();
  });

  it('replies in a thread', async () => {
    const { user, main } = await signedIn();
    await user.click(within(main).getByRole('button', { name: /3 replies/ }));
    const thread = await screen.findByRole('complementary', { name: 'Thread' });
    await user.type(within(thread).getByLabelText('Reply in thread…'), 'Count me in{Enter}');
    expect(await within(thread).findByText('Count me in')).toBeInTheDocument();
    expect(within(main).getByRole('button', { name: /4 replies/ })).toBeInTheDocument();
  });

  it('opens a DM from the sidebar and clears its unread badge', async () => {
    const { user } = await signedIn();
    const dms = screen.getAllByRole('navigation', { name: 'Direct messages' })[0];
    await user.click(within(dms).getByRole('button', { name: /Amara Okafor, Active, 2 unread/ }));
    expect(await screen.findByRole('main', { name: 'Chat with Amara Okafor' })).toBeInTheDocument();
    expect(within(dms).getByRole('button', { name: 'Amara Okafor, Active' })).toBeInTheDocument();
  });

  it('searches messages and jumps to the result', async () => {
    const { user } = await signedIn();
    await user.click(screen.getByRole('button', { name: /Search everything/ }));
    const dialog = screen.getByRole('dialog', { name: 'Search' });
    await user.type(within(dialog).getByLabelText('Search messages and people'), 'northwind');
    await user.click(await within(dialog).findByRole('button', { name: /Northwind renewed/ }, { timeout: 2000 }));
    expect(await screen.findByRole('main', { name: '#client-success' })).toBeInTheDocument();
  });
});
