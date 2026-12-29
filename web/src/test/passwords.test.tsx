import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../App';
import { ConsoleApp } from '../console/ConsoleApp';
import { setupFromAddress } from '../console/Setup';
import { backend } from '../lib/backend';
import { passwordChecks, passwordStrength } from '../lib/passwordRules';
import { PasswordHelp } from '../ui/PasswordHelp';

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); window.location.hash = ''; });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('the rule for a new password', () => {
  it('counts length most when it says how strong a password is', () => {
    expect(passwordStrength('Password1')).toBe(0);
    expect(passwordStrength('Sunny4da')).toBe(1);
    expect(passwordStrength('Sunny4days')).toBe(2);
    expect(passwordStrength('Sunny4days-Blue')).toBe(3);
    expect(passwordStrength('Trois petits Chats 7')).toBe(4);
    expect(passwordChecks('sunny4days').map((c) => c.ok)).toEqual([true, false, true, true]);
  });

  it('ticks the rules off while someone types', async () => {
    const { rerender } = render(<PasswordHelp pw="" />);
    expect(screen.getByRole('status')).toHaveTextContent('Choose a password only you know');
    rerender(<PasswordHelp pw="sunny" />);
    expect(screen.getByRole('status')).toHaveTextContent('Not strong enough yet');
    expect(screen.getByText('8 characters or more').closest('li')).not.toHaveClass('ok');
    rerender(<PasswordHelp pw="Sunny4days-Blue" />);
    expect(screen.getByRole('status')).toHaveTextContent('Strength: Strong');
    expect(screen.getAllByRole('listitem').every((li) => li.classList.contains('ok'))).toBe(true);
    rerender(<PasswordHelp pw="Scotty2026go" about={{ name: 'Scotty N.' }} />);
    expect(screen.getByText('Not a common password, and not your own name').closest('li')).not.toHaveClass('ok');
  });
});

describe('a new account', () => {
  const invited = () => {
    localStorage.setItem('parley.demo.session', JSON.stringify({ userId: 'u-sn', email: 'scotty@acme.com', needsPassword: true }));
    window.location.hash = '#/accept-invite';
  };

  it('chooses a name and a good password, is offered two-step sign-in, then goes in', async () => {
    const user = userEvent.setup();
    invited();
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Join your team 👋' })).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'Steps' })).getByText('Your account').closest('li')).toHaveAttribute('aria-current', 'step');
    await user.type(screen.getByLabelText('New password'), 'Password1');
    await user.type(screen.getByLabelText('Confirm password'), 'Password1');
    await user.click(screen.getByRole('button', { name: 'Save and continue' }));
    expect(await screen.findByText(/too easy to guess/)).toBeInTheDocument();
    // The eye shows what was typed, in both boxes.
    await user.click(screen.getByRole('button', { name: 'Show password' }));
    expect(screen.getByLabelText('New password')).toHaveAttribute('type', 'text');
    for (const box of ['New password', 'Confirm password']) {
      await user.clear(screen.getByLabelText(box));
      await user.type(screen.getByLabelText(box), 'Sunny4days-Blue');
    }
    await user.click(screen.getByRole('button', { name: 'Save and continue' }));
    expect(await screen.findByRole('heading', { name: 'Add extra protection' })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Turn on' })).toBeInTheDocument(); // two-step sign-in, right there
    await user.click(screen.getByRole('button', { name: 'Continue to EA Meet' }));
    expect(window.location.hash).toMatch(/^#\/app/);
  });

  it('gets a new link by itself when the invitation is too old', async () => {
    const user = userEvent.setup();
    const reset = vi.spyOn(backend, 'requestPasswordReset');
    window.location.hash = '#/accept-invite';
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'This link has expired' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Send me a new link' }));
    expect(screen.getByLabelText('Work email')).toHaveAttribute('aria-invalid', 'true');
    await user.type(screen.getByLabelText('Work email'), 'new.person@acme.com');
    await user.click(screen.getByRole('button', { name: 'Send me a new link' }));
    expect(await screen.findByText(/a new link is on its way/)).toBeInTheDocument();
    expect(reset).toHaveBeenCalledWith('new.person@acme.com');
  });

  it('finds "Set your password" on the sign-in page', async () => {
    const user = userEvent.setup();
    window.location.hash = '#/login';
    render(<App />);
    await user.click(await screen.findByRole('link', { name: 'Set your password' }));
    expect(await screen.findByRole('heading', { name: 'Set your password' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send me the link' })).toBeInTheDocument();
  });
});

describe('an administrator’s way into the console', () => {
  it('reads the setup link from the address', () => {
    expect(setupFromAddress('#/setup')).toEqual({ at: 'welcome' });
    expect(setupFromAddress('#/setup?token_hash=a%2Bb')).toEqual({ at: 'link', token: 'a+b' });
    expect(setupFromAddress('')).toBeNull();
    expect(setupFromAddress('#/setupx')).toBeNull();
  });

  it('leads a new administrator from the email to the console: password, two-step sign-in, recovery codes', async () => {
    const user = userEvent.setup();
    window.location.hash = '#/setup';
    render(<ConsoleApp />);
    expect(await screen.findByRole('heading', { name: 'Set up your access to the console' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'I have no password, or I forgot it' }));
    await user.click(screen.getByRole('button', { name: 'Email me the link' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Enter your work email.');
    await user.type(screen.getByLabelText('Email'), 'scotty@acme.com');
    await user.click(screen.getByRole('button', { name: 'Email me the link' }));
    expect(await screen.findByRole('heading', { name: 'Check your email' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Open the link' })); // demo mode stands in for the email
    await user.click(screen.getByRole('button', { name: 'Continue' }));

    // Step 1: a password that passes the rule.
    await user.type(await screen.findByLabelText('New password'), 'Scotty2026x');
    await user.type(screen.getByLabelText('Type it again'), 'Scotty2026x');
    await user.click(screen.getByRole('button', { name: 'Save password' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/your name or your email address/);
    for (const box of ['New password', 'Type it again']) {
      await user.clear(screen.getByLabelText(box));
      await user.type(screen.getByLabelText(box), 'Sunny4days-Blue');
    }
    await user.click(screen.getByRole('button', { name: 'Save password' }));

    // Step 2: two-step sign-in. The password just chosen is not asked for again.
    expect(await screen.findByRole('heading', { name: 'Turn on two-step sign-in' })).toBeInTheDocument();
    expect(screen.queryByLabelText(/to be sure it’s you/)).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Start' }));
    expect(await screen.findByRole('img', { name: 'QR code for your authenticator app' })).toBeInTheDocument();
    await user.type(screen.getByLabelText('6-digit code'), '000000');
    await user.click(screen.getByRole('button', { name: 'Turn on' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/That code is wrong/);
    await user.clear(screen.getByLabelText('6-digit code'));
    await user.type(screen.getByLabelText('6-digit code'), '123456');
    await user.click(screen.getByRole('button', { name: 'Turn on' }));

    // Step 3: the recovery codes, then the console.
    expect(await screen.findByRole('heading', { name: 'You’re all set' })).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'Recovery codes' })).getAllByRole('listitem')).toHaveLength(10);
    await user.click(screen.getByRole('button', { name: 'I’ve saved them. Open the console' }));
    expect(await screen.findByRole('button', { name: 'Sign out' })).toBeInTheDocument();
    expect(window.location.hash).toBe('');
  });

  it('offers "Forgot your password?" on the console’s sign-in page, and the way back', async () => {
    const user = userEvent.setup();
    render(<ConsoleApp />);
    await user.click(await screen.findByRole('button', { name: 'Forgot your password?' }));
    expect(screen.getByRole('heading', { name: 'Choose or reset your password' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Back to sign in' }));
    expect(await screen.findByRole('heading', { name: 'Sign in to the console' })).toBeInTheDocument();
  });
});
