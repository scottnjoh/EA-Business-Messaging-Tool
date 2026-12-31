import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../App';
import { ConsoleApp } from '../console/ConsoleApp';
import { backend } from '../lib/backend';
import { DEMO_PASSWORD, DEMO_SIGN_IN_CODE } from '../lib/demoBackend';
import { errorCodes, qrSquares } from '../lib/qr';
import { createServerBackend } from '../lib/serverBackend';

const KEY = 'ea-meet-demo.two-step.u-sn';
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  backend.twoStep.cancel();
  window.location.hash = '#/login';
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function password(user = userEvent.setup()) {
  await user.type(await screen.findByLabelText('Work email'), 'scotty@acme.com');
  await user.type(screen.getByLabelText('Password'), DEMO_PASSWORD);
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
  return user;
}
const inside = () => screen.findByRole('main', { name: '#product-launch' }, { timeout: 3000 });

describe('QR codes', () => {
  it('uses the standard error correction', () => {
    // The published worked example ("HELLO WORLD", version 1, level M).
    expect(errorCodes([32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17], 10)).toEqual([196, 35, 39, 119, 235, 215, 231, 226, 93, 23]);
  });
  it('grows with the text and refuses what does not fit', () => {
    expect(qrSquares('hi')).toHaveLength(21);
    expect(qrSquares('x'.repeat(120))).toHaveLength(45);
    expect(qrSquares('x'.repeat(213))).toHaveLength(57);
    expect(() => qrSquares('x'.repeat(214))).toThrow();
  });
});

describe('two-step sign-in', () => {
  it('is turned on in Settings, then asks for the code, and a recovery code works once', async () => {
    render(<App />);
    const user = await password();
    await inside();
    await user.click(screen.getAllByRole('button', { name: 'Settings' })[0]);
    await user.click(await screen.findByRole('button', { name: /Privacy/ }));
    await user.click(await screen.findByRole('button', { name: 'Turn on' }));
    await user.type(screen.getByLabelText(/Your EA Meet password/), 'wrong');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('That is not your password.')).toBeInTheDocument();
    await user.clear(screen.getByLabelText(/Your EA Meet password/));
    await user.type(screen.getByLabelText(/Your EA Meet password/), DEMO_PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('img', { name: /QR code/ })).toBeInTheDocument();
    await user.type(screen.getByLabelText('6-digit code'), DEMO_SIGN_IN_CODE);
    await user.click(screen.getByRole('button', { name: 'Turn on' }));
    const codes = within(await screen.findByRole('list', { name: 'Recovery codes' })).getAllByRole('listitem').map((x) => x.textContent!);
    expect(codes).toHaveLength(10);
    await user.click(screen.getByRole('button', { name: 'I’ve saved them' }));
    expect(await screen.findByText(/10 recovery codes left/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Sign out on this device' }));

    await password(user);
    await user.type(await screen.findByLabelText('Code'), '000000');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText(/That code is wrong/)).toBeInTheDocument();
    await user.clear(screen.getByLabelText('Code'));
    await user.type(screen.getByLabelText('Code'), codes[0].toLowerCase());
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(screen.queryByLabelText('Code')).toBeNull(), { timeout: 3000 });
    expect(JSON.parse(localStorage.getItem(KEY)!)).toHaveLength(9);
  }, 15_000);

  it('changing the password asks for the current one', async () => {
    render(<App />);
    const user = await password();
    await inside();
    await user.click(screen.getAllByRole('button', { name: 'Settings' })[0]);
    await user.click(await screen.findByRole('button', { name: /Privacy/ }));
    await user.type(await screen.findByLabelText('Current password'), 'wrong');
    await user.type(screen.getByLabelText('New password'), 'Better2day');
    await user.type(screen.getByLabelText('Type it again'), 'Better2day');
    await user.click(screen.getByRole('button', { name: 'Change password' }));
    expect(await screen.findByText('That is not your password.')).toBeInTheDocument();
    await user.clear(screen.getByLabelText('Current password'));
    await user.type(screen.getByLabelText('Current password'), DEMO_PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Change password' }));
    expect(await screen.findByText(/other devices were signed out/)).toBeInTheDocument();
  }, 15_000);

  it('also asks after an emailed code, and Cancel goes back without signing in', async () => {
    localStorage.setItem(KEY, '["AAAAA-BBBBB"]');
    render(<App />);
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Work email'), 'scotty@acme.com');
    await user.click(screen.getByRole('button', { name: /Email me a sign-in link/ }));
    await user.type(await screen.findByLabelText(/6-digit code from the email/), DEMO_SIGN_IN_CODE);
    await user.click(screen.getByRole('button', { name: 'Sign in with code' }));
    expect(await screen.findByLabelText('Code')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByLabelText('Work email')).toBeInTheDocument();
    expect(await backend.getSession()).toBeNull();
  });

  it('asks in the console too', async () => {
    localStorage.setItem(KEY, '["AAAAA-BBBBB"]');
    render(<ConsoleApp />);
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Email'), 'scotty@acme.com');
    await user.type(screen.getByLabelText('Password'), DEMO_PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await user.type(await screen.findByLabelText('Code'), DEMO_SIGN_IN_CODE);
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('button', { name: 'Sign out' })).toBeInTheDocument();
  });

  it('sends the ticket and the code to the server, and nobody is signed in in between', async () => {
    const sent: [string, unknown][] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, o: RequestInit) => {
      sent.push([new URL(url).pathname, JSON.parse(String(o.body))]);
      const body = url.endsWith('/second-step') ? { token: 't1', user: { id: 'u1', email: 'a@x.com', needsPassword: false } } : { twoStep: 'ticket' };
      return new Response(JSON.stringify(body), { status: 200 });
    }));
    const b = createServerBackend('https://s.example.com');
    await b.signIn('a@x.com', 'Passw0rd', true);
    expect(b.twoStep.waiting()).toBe(true);
    expect(await b.getSession()).toBeNull();
    await b.twoStep.finish(' 123456 ');
    expect(b.twoStep.waiting()).toBe(false);
    expect((await b.getSession())?.userId).toBe('u1');
    expect(sent).toEqual([
      ['/api/auth/sign-in', { email: 'a@x.com', password: 'Passw0rd', twoStep: true }],
      ['/api/auth/second-step', { ticket: 'ticket', code: '123456' }],
    ]);
  });
});
