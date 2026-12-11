import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../App';
import { DEMO_SIGN_IN_CODE } from '../lib/demoBackend';
import { detectPlatform, runningAsApp } from '../lib/install';

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  window.location.hash = '';
});
afterEach(cleanup);

describe('sign in with an emailed link', () => {
  it('sends a link, then signs in with the code from the email', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.type(await screen.findByLabelText('Work email'), 'scotty@acme.com');
    await user.click(screen.getByRole('button', { name: 'Email me a sign-in link' }));
    expect(await screen.findByRole('heading', { name: /Check your email/ })).toBeInTheDocument();
    expect(screen.getByText(/If/).textContent).toContain('scotty@acme.com');
    // A wrong code is refused.
    await user.type(screen.getByLabelText(/6-digit code/), '000000');
    await user.click(screen.getByRole('button', { name: 'Sign in with code' }));
    expect(await screen.findByText(/wrong or has expired/)).toBeInTheDocument();
    // The right one signs you in.
    await user.clear(screen.getByLabelText(/6-digit code/));
    await user.type(screen.getByLabelText(/6-digit code/), DEMO_SIGN_IN_CODE);
    await user.click(screen.getByRole('button', { name: 'Sign in with code' }));
    await screen.findByRole('main', { name: '#product-launch' }, { timeout: 3000 });
  });

  it('asks for a valid email before sending', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.type(await screen.findByLabelText('Work email'), 'not-an-email');
    await user.click(screen.getByRole('button', { name: 'Email me a sign-in link' }));
    expect(screen.queryByRole('heading', { name: /Check your email/ })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Work email')).toHaveAttribute('aria-invalid', 'true');
  });

  it('only accepts digits in the code box', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.type(await screen.findByLabelText('Work email'), 'scotty@acme.com');
    await user.click(screen.getByRole('button', { name: 'Email me a sign-in link' }));
    const box = await screen.findByLabelText(/6-digit code/);
    await user.type(box, '12a34-5678');
    expect(box).toHaveValue('123456');
  });
});

describe('get the app', () => {
  it('works out which app to offer', () => {
    expect(detectPlatform('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140', 0)).toBe('windows');
    expect(detectPlatform('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) Safari/605', 0)).toBe('mac');
    expect(detectPlatform('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) Safari/605', 5)).toBe('ios'); // iPad
    expect(detectPlatform('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', 5)).toBe('ios');
    expect(detectPlatform('Mozilla/5.0 (Linux; Android 15; Pixel 9) Chrome/140', 5)).toBe('android');
    expect(detectPlatform('Mozilla/5.0 (X11; Linux x86_64)', 0)).toBe('other');
  });

  it('knows when it is already running as an installed app', () => {
    expect(runningAsApp()).toBe(false);
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    expect(runningAsApp()).toBe(true);
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  });
});
