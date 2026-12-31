import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../App';
import { DEMO_PASSWORD } from '../lib/demoBackend';
import { createDemoChat } from '../lib/demoChat';
import { fileBadge, fileProblem, formatBytes, MAX_FILE_BYTES } from '../lib/files';
import { messagePreview } from '../lib/chatRules';

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  window.location.hash = '#/login';
});
afterEach(cleanup);

const pdf = (name = 'notes.pdf', size = 2048) => new File([new Uint8Array(size)], name, { type: 'application/pdf' });

async function signedIn() {
  const user = userEvent.setup();
  render(<App />);
  await user.type(await screen.findByLabelText('Work email'), 'scotty@acme.com');
  await user.type(screen.getByLabelText('Password'), DEMO_PASSWORD);
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
  const main = await screen.findByRole('main', { name: '#product-launch' }, { timeout: 2000 });
  return { user, main };
}

describe('file rules', () => {
  it('blocks programs, empty files and files over 25 MB', () => {
    expect(fileProblem({ name: 'report.pdf', size: 10 })).toBeNull();
    expect(fileProblem({ name: 'setup.EXE', size: 10 })).toMatch(/programs/);
    expect(fileProblem({ name: 'page.html', size: 10 })).toMatch(/programs/);
    expect(fileProblem({ name: 'big.zip', size: MAX_FILE_BYTES + 1 })).toMatch(/25 MB/);
    expect(fileProblem({ name: 'empty.txt', size: 0 })).toMatch(/empty/);
  });
  it('labels files like the design', () => {
    expect(fileBadge({ name: 'a.pdf', mime: 'application/pdf' })).toMatchObject({ label: 'PDF', group: 'docs' });
    expect(fileBadge({ name: 'b.xlsx', mime: '' })).toMatchObject({ label: 'XLS', group: 'docs' });
    expect(fileBadge({ name: 'c.png', mime: 'image/png' })).toMatchObject({ label: 'PNG', group: 'images' });
    expect(fileBadge({ name: 'd.mp3', mime: 'audio/mpeg' }).group).toBe('audio');
    expect(formatBytes(4_404_019)).toBe('4.2 MB');
    expect(formatBytes(880_640)).toBe('860 KB');
  });
  it('previews a files-only message by its file', () => {
    expect(messagePreview({ body: '', files: [{ name: 'deck.pdf' } as never] })).toBe('📎 deck.pdf');
  });
});

describe('demo file rules match the database rules', () => {
  it('uploads, then sends a files-only message', async () => {
    const api = createDemoChat('u-sn');
    const f = await api.uploadFile('c-general', pdf());
    expect(f.messageId).toBeNull();
    const m = await api.sendMessage('c-general', '', null, [f.id]);
    expect(m.files.map((x) => x.name)).toEqual(['notes.pdf']);
    expect((await api.listFiles()).some((x) => x.id === f.id)).toBe(true);
  });
  it('refuses blocked types, non-members and conversations with files off', async () => {
    const api = createDemoChat('u-sn');
    await expect(api.uploadFile('c-general', new File(['x'], 'run.bat'))).rejects.toThrow(/programs/);
    await expect(createDemoChat('u-pn').uploadFile('c-design', pdf())).rejects.toThrow(/member/);
    await api.updateConversation('g-lead', { allowFiles: false });
    await expect(api.uploadFile('g-lead', pdf())).rejects.toThrow(/turned off/);
  });
  it("won't attach someone else's upload, and deleting a message removes its files", async () => {
    const api = createDemoChat('u-sn');
    const f = await api.uploadFile('c-general', pdf());
    await expect(createDemoChat('u-ao').sendMessage('c-general', 'mine', null, [f.id])).rejects.toThrow(/not ready/);
    const m = await api.sendMessage('c-general', 'here', null, [f.id]);
    await api.deleteMessage(m.id);
    expect((await api.listFiles()).some((x) => x.id === f.id)).toBe(false);
  });
});

describe('files UI', () => {
  it('shows the seeded deck on its message with preview and download', async () => {
    const { main } = await signedIn();
    expect(within(main).getByText('Q1-Launch-Deck-v4.pdf')).toBeInTheDocument();
    expect(within(main).getByRole('button', { name: 'Preview Q1-Launch-Deck-v4.pdf' })).toBeInTheDocument();
    expect(within(main).getByRole('button', { name: 'Download Q1-Launch-Deck-v4.pdf' })).toBeInTheDocument();
  });

  it('attaches a file and sends it', async () => {
    const { user, main } = await signedIn();
    const input = main.querySelector('.composer input[type=file]') as HTMLInputElement;
    await user.upload(input, pdf('Agenda.pdf'));
    expect(await within(main).findByText('2 KB', {}, { timeout: 2000 })).toBeInTheDocument();
    await user.click(within(main).getByRole('button', { name: 'Send message' }));
    expect(await within(main).findByRole('button', { name: 'Download Agenda.pdf' })).toBeInTheDocument();
  });

  it('says why a blocked file was not attached', async () => {
    const { user, main } = await signedIn();
    const input = main.querySelector('.composer input[type=file]') as HTMLInputElement;
    await userEvent.setup({ applyAccept: false }).upload(input, new File(['x'], 'tool.exe'));
    expect(await within(main).findByText(/programs and scripts/)).toBeInTheDocument();
    expect(within(main).getByRole('button', { name: 'Send message' })).toBeDisabled();
    void user;
  });

  it('lists files on the Files page and opens a preview', async () => {
    const { user } = await signedIn();
    await user.click(screen.getAllByRole('button', { name: 'Files' })[0]);
    const page = await screen.findByRole('main', { name: 'Files' });
    expect(await within(page).findByText('Pricing-Tiers-2027.xlsx')).toBeInTheDocument();
    await user.click(within(page).getByRole('tab', { name: 'Images' }));
    expect(within(page).queryByText('Pricing-Tiers-2027.xlsx')).toBeNull();
    expect(within(page).getByText('Banner-Variants.png')).toBeInTheDocument();
    await user.dblClick(within(page).getByRole('button', { name: 'Banner-Variants.png, select' }));
    expect(await screen.findByRole('dialog', { name: 'Preview of Banner-Variants.png' })).toBeInTheDocument();
  });
});
