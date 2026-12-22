import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../App';
import { DEMO_PASSWORD } from '../lib/demoBackend';

// The platform console, against the demo backend.

async function signIn(email: string) {
  const user = userEvent.setup();
  render(<App />);
  await user.type(await screen.findByLabelText('Work email'), email);
  await user.type(screen.getByLabelText('Password'), DEMO_PASSWORD);
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
  return user;
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  window.location.hash = '';
});
afterEach(cleanup);

describe('platform console', () => {
  it('lets the owner send changes to staging and roll them back', async () => {
    const user = await signIn('scotty@acme.com');
    await screen.findAllByText(/general/i);
    act(() => { window.location.hash = '#/console'; });
    expect(await screen.findByRole('heading', { name: 'Platform console' })).toBeInTheDocument();
    const lanes = await screen.findByRole('region', { name: 'Environments' });
    expect(within(lanes).getByRole('heading', { name: 'Development' })).toBeInTheDocument();
    expect(within(lanes).getByRole('heading', { name: 'Production' })).toBeInTheDocument();

    await user.click(within(lanes).getByRole('button', { name: 'Send to Staging' }));
    const panel = await screen.findByRole('region', { name: 'Move Development to Staging' });
    expect(within(panel).getByText('Company setup wizard')).toBeInTheDocument();
    await user.click(within(panel).getByRole('button', { name: 'Send to Staging' }));
    expect(await screen.findByText(/is in Staging/)).toBeInTheDocument();

    const hist = screen.getByRole('region', { name: 'Release history' });
    expect(await within(hist).findByText('Development → Staging')).toBeInTheDocument();
    const rollbacks = within(hist).getAllByRole('button', { name: 'Roll back' });
    await user.click(rollbacks[0]);
    await user.click(within(hist).getByRole('button', { name: 'Yes, roll back' }));
    expect(await screen.findByText(/back to how it was before release/)).toBeInTheDocument();
  });

  it('is closed to everyone but the owner', async () => {
    await signIn('amara@acme.com');
    await screen.findAllByText(/general/i);
    act(() => { window.location.hash = '#/console'; });
    expect(await screen.findByText('Only the platform owner can open the console.')).toBeInTheDocument();
  });
});
