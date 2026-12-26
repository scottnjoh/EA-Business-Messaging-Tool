import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../App';
import { camel } from '../lib/serverCompanies';
import { DEMO_PASSWORD, DEMO_SIGN_IN_CODE } from '../lib/demoBackend';

const go = (hash: string) => { window.location.hash = hash; };
afterEach(cleanup);
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  go('');
  vi.spyOn(window, 'confirm').mockReturnValue(true);
});

async function signIn(email: string) {
  go('#/login');
  await userEvent.type(await screen.findByLabelText('Work email'), email);
  await userEvent.type(screen.getByLabelText('Password'), DEMO_PASSWORD);
  await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
  await screen.findByRole('button', { name: /^Workspace: / });
}

/** Everything a new customer does, from the home page to an open workspace. */
async function register(email: string, company: string) {
  const user = userEvent.setup();
  go('#/signup');
  await user.type(await screen.findByLabelText('Work email'), email);
  await user.click(screen.getByRole('button', { name: 'Email me a code' }));
  await user.type(await screen.findByLabelText('Code'), DEMO_SIGN_IN_CODE);
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  await user.type(await screen.findByLabelText('Full name'), 'Nadia Ngo');
  await user.type(screen.getByLabelText('Password'), 'Passw0rd');
  await user.type(screen.getByLabelText('Confirm password'), 'Passw0rd');
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  await user.type(await screen.findByLabelText('Company name'), company);
  await user.click(screen.getByRole('button', { name: 'Create company' }));
  expect(screen.getByRole('alert')).toHaveTextContent('how many people');
  // The number of people picks the server size; a smaller one can't be chosen.
  await user.type(screen.getByLabelText('How many people will use EA Meet?'), '12');
  expect(screen.getByRole('radio', { name: /^Team/ })).toBeChecked();
  expect(screen.getByRole('radio', { name: /^Starter/ })).toBeDisabled();
  await user.clear(screen.getByLabelText('How many people will use EA Meet?'));
  await user.type(screen.getByLabelText('How many people will use EA Meet?'), '4');
  expect(screen.getByRole('radio', { name: /^Micro/ })).toBeChecked();
  await user.clear(screen.getByLabelText('How many people will use EA Meet?'));
  await user.type(screen.getByLabelText('How many people will use EA Meet?'), '8');
  expect(screen.getByRole('radio', { name: /^Starter/ })).toBeChecked();
  await user.click(screen.getByRole('button', { name: 'Create company' }));
  await screen.findByRole('heading', { name: `${company} is ready` });
}

describe('the public website', () => {
  it('shows the home page first, with ways to sign in, register and see plans', async () => {
    const user = userEvent.setup();
    render(<App />);
    expect(await screen.findByRole('heading', { level: 1, name: 'EA Meet' })).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'Main' });
    expect(within(nav).getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '#/login');
    expect(within(nav).getByRole('link', { name: 'Try for free' })).toHaveAttribute('href', '#/signup');
    expect(within(nav).getByRole('link', { name: 'Get the app' })).toHaveAttribute('href', '#/download');
    expect(await screen.findByRole('link', { name: /^Micro For up to 5 people, with 1 GB for files/ })).toHaveAttribute('href', '#/pricing');
    // No price is made up: until the owner sets one, there is an address to write to.
    await user.click(within(nav).getByRole('link', { name: 'Plans and prices' }));
    const sizes = (await screen.findByRole('columnheader', { name: 'Room for files' })).closest('table')!;
    expect(within(sizes).getAllByRole('rowheader').map((x) => x.textContent)).toEqual(['Up to 5', 'Up to 10', 'Up to 25', 'Up to 50', 'Up to 100', 'More than 100']);
    expect(within(sizes).queryByRole('columnheader', { name: 'Price a month' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Write to us' })).toHaveAttribute('href', 'mailto:contact@cm-ea.com');
  });

  it('shows every feature by subject, and a card leads to its subject', async () => {
    const user = userEvent.setup();
    render(<App />);
    const chat = await screen.findByRole('tab', { name: 'Chat' });
    expect(chat).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText(/^One place for each client, project or department/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Find it again' }));
    expect(screen.getByText(/^Search every message and file/)).toBeInTheDocument();
    expect(screen.queryByText(/^One place for each client, project or department/)).toBeNull();
    chat.focus();
    await user.keyboard('{ArrowLeft}');
    expect(screen.getByRole('tab', { name: 'Security' })).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Two-step sign-in' })).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: /Clients join from a link/ }));
    expect(screen.getByRole('tab', { name: 'Calls and meetings' })).toHaveAttribute('aria-selected', 'true');
  });

  it('opens the app after signing in; signing out goes to sign-in', async () => {
    render(<App />);
    await signIn('amara@acme.com');
    expect(window.location.hash).toBe('#/app');
    expect(screen.queryByRole('heading', { level: 1, name: 'EA Meet' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Platform' })).toBeNull();
    const { backend } = await import('../lib/backend');
    await backend.signOut();
    expect(await screen.findByRole('heading', { level: 2, name: 'Sign in' })).toBeInTheDocument();
  });

  it('is what the address on its own shows, also when signed in, with the way into the app', async () => {
    const user = userEvent.setup();
    render(<App />);
    await signIn('amara@acme.com');
    go('#/');
    expect(await screen.findByRole('heading', { level: 1, name: 'EA Meet' })).toBeInTheDocument();
    await user.click(within(screen.getByRole('main')).getByRole('link', { name: 'Open EA Meet' }));
    expect(window.location.hash).toBe('#/app');
    expect(screen.queryByRole('heading', { level: 1, name: 'EA Meet' })).toBeNull();
  });

  it('skips the website inside an installed app', async () => {
    const real = window.matchMedia;
    window.matchMedia = ((q: string) => ({ ...real?.(q), matches: q.includes('standalone'), addEventListener() {}, removeEventListener() {} })) as typeof window.matchMedia;
    render(<App />);
    expect(await screen.findByRole('heading', { level: 2, name: 'Sign in' })).toBeInTheDocument();
    window.matchMedia = real;
  });
});

describe('companies', () => {
  it('registers a company, orders a plan and is active once the owner confirms the payment', async () => {
    const user = userEvent.setup();
    const view = render(<App />);
    await register('nadia@northwind.com', 'Northwind');
    await user.click(screen.getAllByRole('link', { name: 'Open EA Meet' })[0]);
    expect(await screen.findByText('Free trial: 15 days left')).toBeInTheDocument();
    go('#/company');
    expect(await screen.findByText(/isn’t published yet/)).toBeInTheDocument();
    go('#/platform');
    expect(await screen.findByText('Only the platform owner can do that')).toBeInTheDocument();
    view.unmount();

    // The platform owner sets a price.
    localStorage.removeItem('parley.demo.session');
    const owner = render(<App />);
    await signIn('scotty@acme.com');
    go('#/platform');
    const starter = await screen.findByRole('form', { name: 'Starter plan' });
    await user.type(within(starter).getByLabelText(/Price a month/), '15');
    const year = within(starter).getByLabelText(/Price a year/);
    await user.type(year, '181');
    await user.click(within(starter).getByRole('button', { name: 'Save Starter' }));
    expect(within(starter).getByRole('alert')).toHaveTextContent('can’t cost more than twelve months');
    await user.clear(year);
    await user.type(year, '150');
    await user.click(within(starter).getByRole('button', { name: 'Save Starter' }));
    expect(await screen.findByText('Starter saved.')).toBeInTheDocument();
    owner.unmount();

    const { backend } = await import('../lib/backend');
    const asUser = async (email: string) => { await backend.signOut(); await backend.signIn(email, DEMO_PASSWORD, true); };
    // The website: monthly first, yearly with one press.
    await backend.signOut();
    go('#/pricing');
    const visitor = render(<App />);
    expect(await screen.findByText('USD 15')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Yearly, 16% cheaper' }));
    expect(screen.getByRole('columnheader', { name: 'Price a year' })).toBeInTheDocument();
    expect(screen.getByText('USD 150')).toBeInTheDocument();
    visitor.unmount();
    await asUser('nadia@northwind.com');
    const admin = render(<App />);
    go('#/company');
    const people = await screen.findByLabelText('How many people?');
    await user.clear(people);
    await user.type(people, '8');
    // A year at once costs less than 12 × 15, and the price is for the company, whatever the number of people.
    expect(screen.getByText('USD 150')).toBeInTheDocument();
    expect(screen.getByRole('option', { name: '1 year, 16% cheaper' })).toBeInTheDocument();
    expect(screen.getByText(/You save USD 30/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Place order' }));
    expect(await screen.findByRole('heading', { name: 'How to pay' })).toBeInTheDocument();
    admin.unmount();

    await asUser('scotty@acme.com');
    const back = render(<App />);
    go('#/platform');
    await user.click(await screen.findByRole('button', { name: 'Payment received' }));
    expect(await screen.findByText(/Northwind is paid/)).toBeInTheDocument();
    back.unmount();

    await asUser('nadia@northwind.com');
    render(<App />);
    go('#/company');
    expect(await screen.findByText('1 of 10')).toBeInTheDocument();
    expect(screen.getByText('Active')).toBeInTheDocument();
  }, 40_000);

  it('invites many colleagues at once and lets the company’s email domain join', async () => {
    const user = userEvent.setup();
    const view = render(<App />);
    await register('nadia@northwind.com', 'Northwind');
    await user.type(screen.getByLabelText('Your colleagues’ email addresses'), 'a@x.com, b@x.com');
    await user.click(screen.getByRole('button', { name: 'Invite 2 people' }));
    expect(await screen.findByText('2 colleagues invited.')).toBeInTheDocument();
    const box = await screen.findByRole('checkbox', { name: /@northwind.com address join/ });
    await user.click(box);
    await waitFor(() => expect(box).toBeChecked());
    view.unmount();

    const { backend } = await import('../lib/backend');
    await backend.signOut();
    await backend.companies.verifySignUpCode('omar@northwind.com', DEMO_SIGN_IN_CODE);
    await backend.setPassword('Passw0rd');
    render(<App />);
    go('#/signup');
    await user.click(await screen.findByRole('button', { name: 'Join Northwind' }));
    expect(await screen.findByRole('button', { name: /^Workspace: Northwind/ })).toBeInTheDocument();
  }, 30_000);

  it('keeps an invitation while you sign in', async () => {
    const user = userEvent.setup();
    render(<App />);
    go('#/join?token=abc');
    await user.click(await screen.findByRole('link', { name: 'Sign in' }));
    await user.type(await screen.findByLabelText('Work email'), 'amara@acme.com');
    await user.type(screen.getByLabelText('Password'), DEMO_PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('This invitation can’t be used')).toBeInTheDocument(); // the preview has none
    expect(window.location.hash).toBe('#/join?token=abc');
  });

  it('reads the server’s names', () => {
    expect(camel({ trial_ends_at: 'x', orders: [{ unit_price: 1 }], a: null })).toEqual({ trialEndsAt: 'x', orders: [{ unitPrice: 1 }], a: null });
  });
});
