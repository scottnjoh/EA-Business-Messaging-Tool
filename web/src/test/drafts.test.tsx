import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../App';
import { backend } from '../lib/backend';
import { DEMO_PASSWORD } from '../lib/demoBackend';
import { clearDrafts, readDraft, writeDraft } from '../lib/drafts';

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); window.location.hash = '#/login'; });
afterEach(() => { cleanup(); });

async function signIn() {
  const user = userEvent.setup();
  render(<App />);
  await user.type(await screen.findByLabelText('Work email'), 'scotty@acme.com');
  await user.type(screen.getByLabelText('Password'), DEMO_PASSWORD);
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
  return user;
}
const channel = async (name: string) => within(await screen.findByRole('navigation', { name: 'Channels' })).getByRole('button', { name: new RegExp(`^${name}`) });
const box = () => screen.getByRole('textbox', { name: /^Message #/ });

describe('drafts', () => {
  it('are kept per person and per place, and text with only spaces is none', () => {
    writeDraft('u1', 'c1', 'Hello there');
    writeDraft('u1', 'c1#m9', 'In a thread');
    writeDraft('u2', 'c1', 'Someone else');
    expect([readDraft('u1', 'c1'), readDraft('u1', 'c1#m9'), readDraft('u2', 'c1'), readDraft('u1', 'c2'), readDraft('', 'c1')]).toEqual(['Hello there', 'In a thread', 'Someone else', '', '']);
    writeDraft('u1', 'c1', '   \n ');
    expect(readDraft('u1', 'c1')).toBe('');
    clearDrafts();
    expect(readDraft('u2', 'c1')).toBe('');
  });

  it('keep what was typed when you go to another chat and come back, and mark the chat', async () => {
    const user = await signIn();
    await user.click(await channel('general'));
    await user.type(box(), 'Half a thought about the');
    await user.click(await channel('product-launch'));
    expect(box()).toHaveValue(''); // the other chat has its own box
    expect(within(await channel('general')).getByText(', draft')).toBeInTheDocument();
    await user.type(box(), 'Another one');

    await user.click(await channel('general'));
    expect(box()).toHaveValue('Half a thought about the');
    expect(within(await channel('general')).queryByText(', draft')).toBeNull(); // not on the chat you are in
    expect(within(await channel('product-launch')).getByText(', draft')).toBeInTheDocument();

    // Sending empties the box and the draft with it.
    await user.type(box(), ' launch{Enter}');
    expect((await screen.findAllByText('Half a thought about the launch')).length).toBeGreaterThan(0);
    expect(box()).toHaveValue('');
    await user.click(await channel('product-launch'));
    expect(box()).toHaveValue('Another one');
    await user.click(await channel('general'));
    expect(box()).toHaveValue('');
  });

  it('are still there after closing and opening EA Meet, and gone after signing out', async () => {
    const user = await signIn();
    await user.click(await channel('general'));
    await user.type(box(), 'Kept over a restart');
    cleanup();
    render(<App />);
    await user.click(await channel('general'));
    expect(box()).toHaveValue('Kept over a restart');
    await backend.signOut();
    await screen.findByLabelText('Work email');
    expect(Object.keys(localStorage).filter((k) => k.startsWith('eameet.draft.'))).toEqual([]);
  });
});
