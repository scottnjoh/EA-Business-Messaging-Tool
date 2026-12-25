import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConsoleApp } from '../console/ConsoleApp';
import { DEMO_PASSWORD } from '../lib/demoBackend';

// The console website (separate from the app), against its demo mode.

async function signIn(email: string) {
  const user = userEvent.setup();
  render(<ConsoleApp />);
  await user.type(await screen.findByLabelText('Email'), email);
  await user.type(screen.getByLabelText('Password'), DEMO_PASSWORD);
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
  return user;
}

beforeEach(() => sessionStorage.clear());
afterEach(cleanup);

describe('console website', () => {
  it('lets the owner send changes to staging and roll them back', async () => {
    const user = await signIn('scotty@acme.com');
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
    await user.click(within(hist).getAllByRole('button', { name: 'Roll back' })[0]);
    await user.click(within(hist).getByRole('button', { name: 'Yes, roll back' }));
    expect(await screen.findByText(/back to how it was before release/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByRole('heading', { name: 'Sign in to the console' })).toBeInTheDocument();
  });

  it('turns away everyone but the owner', async () => {
    await signIn('amara@acme.com');
    expect(await screen.findByRole('alert')).toHaveTextContent('not the platform owner');
  });
});
