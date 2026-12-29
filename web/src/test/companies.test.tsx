import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../App';
import { camel } from '../lib/serverCompanies';
import { DEMO_PASSWORD, DEMO_SIGN_IN_CODE } from '../lib/demoBackend';
import type { PlatformSettings } from '../lib/types';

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
  await user.type(screen.getByLabelText('Password'), 'Sunny4days');
  await user.type(screen.getByLabelText('Confirm password'), 'Sunny4days');
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  await user.type(await screen.findByLabelText('Company name'), company);
  // The number of people starts at the fewest that are paid for, and never goes below.
  const how = screen.getByLabelText('How many people will use EA Meet?');
  expect(how).toHaveValue('4');
  expect(screen.getByRole('button', { name: 'One person fewer' })).toBeDisabled();
  await user.clear(how);
  await user.type(how, '150');
  expect(screen.getByText(/We contact you about setting up your own/)).toBeInTheDocument();
  await user.clear(how);
  await user.type(how, '2');
  await user.tab();
  expect(how).toHaveValue('4');
  for (let i = 0; i < 4; i++) await user.click(screen.getByRole('button', { name: 'One person more' }));
  expect(how).toHaveValue('8');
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
    expect(await screen.findByRole('heading', { name: 'One price per person' })).toBeInTheDocument();
    expect(screen.queryByText(/per person a month/)).toBeNull(); // not before the owner sets it
    expect(screen.getByRole('link', { name: 'See the prices' })).toHaveAttribute('href', '#/pricing');
    // No price is made up: until the owner sets one, there is an address to write to.
    await user.click(within(nav).getByRole('link', { name: 'Plans and prices' }));
    expect(await screen.findByText(/^More than 100 people\?/)).toBeInTheDocument();
    expect(screen.queryByLabelText('How many people?')).toBeNull();
    expect(screen.getByRole('link', { name: 'Write to us' })).toHaveAttribute('href', 'mailto:contact@cm-ea.com');
  });

  it('plays the short film only when someone presses play', async () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(<App />);
    const film = await screen.findByLabelText<HTMLVideoElement>('EA Meet in 20 seconds');
    expect(film).toHaveAttribute('src', './site/video/en.mp4');
    expect(film).toHaveAttribute('preload', 'none');
    expect(play).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Play the video' }));
    expect(play).toHaveBeenCalledOnce();
    fireEvent.play(film);
    expect(screen.queryByRole('button', { name: 'Play the video' })).toBeNull();
    expect(film).toHaveAttribute('controls');
    play.mockRestore();
  });

  it('says that storage is unlimited, and for whom', async () => {
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Unlimited storage' })).toBeInTheDocument();
    expect(screen.getByText(/For companies with a paid plan.*the free trial has 1 GB/)).toBeInTheDocument();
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
  it('registers a company, gets an invoice, reports the payment, and is active once the owner has found the money', async () => {
    const user = userEvent.setup();
    const view = render(<App />);
    await register('nadia@northwind.com', 'Northwind');
    expect(screen.queryByText('Your quote')).toBeNull(); // no price yet, so nothing is promised
    await user.click(screen.getAllByRole('link', { name: 'Open EA Meet' })[0]);
    expect(await screen.findByText('Free trial: 15 days left')).toBeInTheDocument();
    go('#/company');
    expect(await screen.findByText(/isn’t published yet/)).toBeInTheDocument();
    go('#/platform');
    expect(await screen.findByText('Only the platform owner can do that')).toBeInTheDocument();
    view.unmount();

    // The platform owner sets the price.
    localStorage.removeItem('parley.demo.session');
    const owner = render(<App />);
    await signIn('scotty@acme.com');
    go('#/platform');
    const form = await screen.findByRole('form', { name: 'Company plan' });
    const type = async (label: string | RegExp, text: string) => { const f = within(form).getByLabelText(label); await user.clear(f); await user.type(f, text); };
    const save = () => user.click(within(form).getByRole('button', { name: 'Save Company' }));
    await type(/^A month, by the month/, '2200');
    await type(/^A month, for 3 months/, '2201');
    await save();
    expect(within(form).getByRole('alert')).toHaveTextContent('longer commitment can’t cost more');
    await type(/^A month, for 3 months/, '2150');
    await type(/^A month, for 6 months/, '2100');
    await type(/^A month, for a year/, '2080');
    await save();
    expect(await screen.findByText('Company saved.')).toBeInTheDocument();
    owner.unmount();

    const { backend } = await import('../lib/backend');
    const asUser = async (email: string) => { await backend.signOut(); await backend.signIn(email, DEMO_PASSWORD, true); };
    const set = (x: Partial<PlatformSettings>) => backend.companies.platform().then((d) => backend.companies.saveSettings({ ...d.settings, ...x }));
    await set({ currency: 'XAF', vatRate: 19.25, seller: { name: 'Elite Advisors SARL', niu: 'M01', mtn: '677 00 00 00', mtnName: 'ELITE ADVISORS' } });

    // The website: the price for the visitor's own number of people, for each length of time.
    await backend.signOut();
    go('#/pricing');
    const visitor = render(<App />);
    const how = await screen.findByLabelText('How many people?');
    const out = screen.getByRole('status');
    expect(how).toHaveValue('4');
    expect(out).toHaveTextContent('FCFA 99,840 for 1 year');
    await user.click(screen.getByRole('button', { name: 'One person more' }));
    expect(out).toHaveTextContent('FCFA 124,800 for 1 year');
    await user.click(screen.getByRole('button', { name: '10' }));
    expect(out).toHaveTextContent('FCFA 249,600 for 1 year');
    await user.click(screen.getByRole('button', { name: /^3 months/ }));
    expect(out).toHaveTextContent('FCFA 64,500 for 3 months');
    await user.click(screen.getByRole('button', { name: /^1 month/ }));
    expect(out).toHaveTextContent('FCFA 22,000 for 1 month');
    await user.clear(how);
    await user.type(how, '101');
    expect(within(out).getByRole('link', { name: 'Ask us for a price' })).toBeInTheDocument();
    await user.clear(how);
    await user.type(how, '8');
    await user.click(screen.getByRole('button', { name: /^1 year/ }));
    expect(out).toHaveTextContent('FCFA 199,680 for 1 year');
    expect(screen.getByText('per person a month')).toBeInTheDocument();
    expect(screen.getByText('Prices are before VAT (19.25%).')).toBeInTheDocument();
    visitor.unmount();

    // The client: the invoice, then the reference of the payment.
    await asUser('nadia@northwind.com');
    const admin = render(<App />);
    go('#/company?people=8');
    await screen.findByLabelText('Company’s legal name');
    expect(screen.getByLabelText('How many people?')).toHaveValue('8');
    expect(screen.getByText('FCFA 238,118')).toBeInTheDocument(); // 199,680 and 19.25% VAT
    expect(screen.getByText(/You save FCFA 11,520/)).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Pay for'), '3');
    expect(screen.getByText('FCFA 61,533')).toBeInTheDocument();
    const legal = screen.getByLabelText('Company’s legal name');
    await user.clear(legal);
    await user.type(legal, 'Northwind SARL');
    await user.click(screen.getByRole('button', { name: 'Get my invoice' }));
    const paper = await screen.findByRole('article', { name: /^Pro forma invoice EAM-/ });
    for (const x of ['Elite Advisors SARL', 'Northwind SARL', 'FCFA 51,600', 'FCFA 9,933', 'FCFA 61,533']) expect(within(paper).getByText(x)).toBeInTheDocument();
    expect(screen.getByText('677 00 00 00')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'I have paid' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Enter the reference');
    await user.type(screen.getByLabelText('Payment reference'), 'mp2612.a1');
    await user.click(screen.getByRole('button', { name: 'I have paid' }));
    expect(await screen.findByText('We are checking your payment')).toBeInTheDocument();
    expect(screen.getByText('MP2612.A1')).toBeInTheDocument();
    const link = window.location.hash;
    go('#/company');
    expect(await screen.findByText('Free trial')).toBeInTheDocument(); // a reference alone starts nothing
    expect(screen.queryByRole('button', { name: 'Cancel this order' })).toBeNull();
    admin.unmount();

    await asUser('scotty@acme.com');
    const back = render(<App />);
    go('#/platform');
    expect(await screen.findByText(/They say it is paid. Reference: MP2612.A1/)).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Payment received' }));
    expect(await screen.findByText(/Northwind is paid/)).toBeInTheDocument();
    go(link);
    expect(await screen.findByRole('heading', { name: 'We can’t show this invoice' })).toBeInTheDocument(); // not an admin there
    back.unmount();

    await asUser('nadia@northwind.com');
    render(<App />);
    go('#/company');
    expect(await screen.findByText('1 of 8')).toBeInTheDocument();
    expect(screen.getByText('Active')).toBeInTheDocument();
    expect(screen.getByText('0 B, no limit')).toBeInTheDocument();
    expect(await screen.findByLabelText('How many people?')).toHaveValue('8'); // renewing keeps the places they paid for
    await user.click(screen.getByRole('link', { name: /^EA-\d{4}-0001$/ }));
    expect(await screen.findByRole('article', { name: /^Invoice EA-\d{4}-0001$/ })).toHaveTextContent('reference MP2612.A1');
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
    await backend.setPassword('Sunny4days');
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
