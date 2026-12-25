import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../App';
import { DEMO_PASSWORD } from '../lib/demoBackend';

// Key UI flows, run against the in-browser demo backend (no server needed).

async function signIn(email = 'scotty@acme.com', password = DEMO_PASSWORD) {
  const user = userEvent.setup();
  render(<App />);
  await user.type(await screen.findByLabelText('Work email'), email);
  await user.type(screen.getByLabelText('Password'), password);
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
  return user;
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  window.location.hash = '#/login';
});
afterEach(cleanup);

describe('sign in', () => {
  it('validates the email before sending', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.type(await screen.findByLabelText('Work email'), 'not-an-email');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(screen.getByText(/doesn’t look like an email/)).toBeInTheDocument();
  });

  it('shows one generic error for a wrong password', async () => {
    await signIn('scotty@acme.com', 'wrong-password1');
    expect(await screen.findByRole('alert')).toHaveTextContent('Wrong email or password.');
  });

  it('signs in, shows the directory with presence, and signs out', async () => {
    const user = await signIn();
    expect(await screen.findByRole('main', { name: '#product-launch' }, { timeout: 2000 })).toBeInTheDocument();
    const dms = screen.getAllByRole('navigation', { name: 'Direct messages' })[0];
    expect(within(dms).getByRole('button', { name: 'Amara Okafor, Active, 2 unread' })).toBeInTheDocument();
    expect(within(dms).getByRole('button', { name: 'Léa Fontaine, Away' })).toBeInTheDocument();
    expect(within(dms).getByRole('button', { name: 'Priya Nair, Offline' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Status and account menu' }));
    await user.click(screen.getByRole('menuitem', { name: /Sign out/ }));
    expect(await screen.findByRole('heading', { level: 2, name: 'Sign in' })).toBeInTheDocument();
  });
});

describe('profile and status', () => {
  it('lets you set yourself away and edit your profile', async () => {
    const user = await signIn();
    await screen.findByRole('main', { name: '#product-launch' }, { timeout: 2000 });

    await user.click(screen.getByRole('button', { name: 'Status and account menu' }));
    await user.click(screen.getByRole('menuitemradio', { name: /Away/ }));
    expect(screen.getAllByText(/Away/).length).toBeGreaterThan(0);

    await user.click(screen.getByRole('button', { name: 'Status and account menu' }));
    await user.click(screen.getByRole('menuitem', { name: /Profile/ }));
    const panel = screen.getAllByRole('complementary', { name: 'Scotty N. profile' })[0];
    await user.click(within(panel).getByRole('button', { name: /Edit profile/ }));
    const title = within(panel).getByLabelText('Job title');
    await user.clear(title);
    await user.type(title, 'Head of Product');
    await user.click(within(panel).getByRole('button', { name: 'Save changes' }));
    expect(await within(panel).findByText('Head of Product · Product')).toBeInTheDocument();
  });

  it('rejects an empty name', async () => {
    const user = await signIn();
    await screen.findByRole('main', { name: '#product-launch' }, { timeout: 2000 });
    await user.click(screen.getByRole('button', { name: 'Status and account menu' }));
    await user.click(screen.getByRole('menuitem', { name: /Profile/ }));
    const panel = screen.getAllByRole('complementary', { name: 'Scotty N. profile' })[0];
    await user.click(within(panel).getByRole('button', { name: /Edit profile/ }));
    await user.clear(within(panel).getByLabelText('Full name'));
    await user.click(within(panel).getByRole('button', { name: 'Save changes' }));
    expect(within(panel).getByText('Enter your name.')).toBeInTheDocument();
  });
});

describe('forgot password', () => {
  it('confirms without revealing whether the account exists', async () => {
    const user = userEvent.setup();
    window.location.hash = '#/forgot-password';
    render(<App />);
    await user.type(await screen.findByLabelText('Work email'), 'someone@acme.com');
    await user.click(screen.getByRole('button', { name: 'Send reset link' }));
    expect(await screen.findByText(/If/)).toHaveTextContent('If someone@acme.com has an EA Meet account');
  });
});
