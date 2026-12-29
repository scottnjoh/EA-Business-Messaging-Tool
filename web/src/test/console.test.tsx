import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConsoleApp } from '../console/ConsoleApp';
import { DEMO_PASSWORD } from '../lib/demoBackend';
import { attention, channelName, demoClientAction, resetDemoClients, type ConsoleOverview, type Instance } from '../lib/consoleClients';
import { niceTop } from '../console/Charts';

// The console website (separate from the app), against its demo mode.

async function signIn(email: string) {
  const user = userEvent.setup();
  render(<ConsoleApp />);
  await user.type(await screen.findByLabelText('Email'), email);
  await user.type(screen.getByLabelText('Password'), DEMO_PASSWORD);
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
  return user;
}

beforeEach(() => { sessionStorage.clear(); resetDemoClients(); window.location.hash = ''; });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('console website', () => {
  it('lets the owner send changes to staging and roll them back', async () => {
    const user = await signIn('scotty@acme.com');
    await user.click(await screen.findByRole('link', { name: 'Environments' }));
    const lanes = await screen.findByRole('region', { name: 'Environments' });
    expect(within(lanes).getByRole('heading', { name: 'Development' })).toBeInTheDocument();
    expect(within(lanes).getByRole('heading', { name: 'Production' })).toBeInTheDocument();
    expect(await within(lanes).findByRole('link', { name: 'Open Production' })).toHaveAttribute('href', 'https://meet.example.com');
    expect(within(lanes).getByRole('link', { name: 'Open Staging' })).toHaveAttribute('href', 'https://staging.example.com');
    expect(within(lanes).getByText('Not set up')).toBeInTheDocument();
    await within(lanes).findByRole('button', { name: 'Send to Staging' });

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
    expect(await screen.findByRole('alert')).toHaveTextContent('not an administrator');
  });

  it('adds and removes an administrator, with your own password', async () => {
    const user = await signIn('scotty@acme.com');
    await user.click(await screen.findByRole('link', { name: 'Administrators' }));
    const list = await screen.findByRole('region', { name: 'Who has access' });
    expect(within(list).queryByRole('button')).toBeNull(); // you can't remove yourself
    const add = screen.getByRole('region', { name: 'Add an administrator' });
    expect(within(add).queryByRole('option', { name: /Joel/ })).toBeNull(); // hasn't signed in yet
    await user.selectOptions(within(add).getByLabelText('Colleague'), 'amara');
    expect(within(add).getByText(/They get an email with a guided setup: password, then two-step sign-in/)).toBeInTheDocument();
    await user.type(within(add).getByLabelText('Your own password'), 'wrong');
    await user.click(within(add).getByRole('button', { name: 'Add administrator' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('not your password');
    await user.type(within(add).getByLabelText('Your own password'), DEMO_PASSWORD);
    await user.click(within(add).getByRole('button', { name: 'Add administrator' }));
    expect(await screen.findByText(/Amara Diallo is an administrator now/)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    await user.click(await within(list).findByRole('button', { name: 'Remove Amara Diallo' }));
    expect(within(list).getByText(/can’t open the console yet/)).toBeInTheDocument();
    await user.type(within(list).getByLabelText('Your own password'), DEMO_PASSWORD);
    await user.click(within(list).getByRole('button', { name: 'Yes, remove' }));
    expect(await screen.findByText(/Amara Diallo can’t open the console any more/)).toBeInTheDocument();
    expect(await screen.findByText(/Amara Diallo was removed/)).toBeInTheDocument();
  });

  it('shows what needs attention and opens the client', async () => {
    const user = await signIn('scotty@acme.com');
    const todo = await screen.findByRole('region', { name: 'Needs your attention' });
    const row = within(todo).getByText('Savane Foods has not renewed its plan.').closest('li')!;
    expect(screen.getByRole('img', { name: /^Messages, last 30 days/ })).toBeInTheDocument();
    await user.click(within(row).getByRole('button', { name: 'Open client' }));
    expect(await screen.findByRole('heading', { name: 'Savane Foods' })).toBeInTheDocument();
    expect(window.location.hash).toBe('#/client/savane');
    expect(await screen.findByRole('region', { name: 'People' })).toBeInTheDocument();
  });

  it('deactivates and activates a client, and a payment activates one that had not paid', async () => {
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const user = await signIn('scotty@acme.com');
    await user.click(await screen.findByRole('link', { name: 'Clients' }));
    await user.click(await screen.findByRole('button', { name: 'Deactivate Kribi Logistics' }));
    expect(await screen.findByText(/Kribi Logistics is deactivated/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Activate Kribi Logistics' }));
    expect(await screen.findByText(/Kribi Logistics is active again/)).toBeInTheDocument();
    expect(ask).toHaveBeenCalledTimes(1); // it has paid, so activating needs no question

    await user.click(screen.getByRole('button', { name: /^Unpaid/ }));
    const list = screen.getByRole('region', { name: 'Client list' });
    expect(within(list).queryByText('Kribi Logistics')).toBeNull();
    await user.click(within(list).getByRole('button', { name: 'Douala Print' }));
    const plan = await screen.findByRole('region', { name: 'Plan and payment' });
    expect(within(plan).getByText('Deactivated')).toBeInTheDocument();
    expect((await within(plan).findByText('Own bucket at Wasabi')).parentElement).toHaveTextContent('ea-meet-douala-print-1f2e3d4c');
    await user.click(within(plan).getByRole('button', { name: 'Record a payment' }));
    await user.click(within(plan).getByRole('button', { name: 'Save payment' }));
    expect(within(plan).getByRole('alert')).toHaveTextContent('how many people they paid for');
    await user.type(within(plan).getByLabelText('People'), '5');
    await user.click(within(plan).getByRole('button', { name: 'Save payment' }));
    expect(within(plan).getByRole('alert')).toHaveTextContent('7 people already');
    await user.clear(within(plan).getByLabelText('People'));
    await user.type(within(plan).getByLabelText('People'), '9');
    await user.click(within(plan).getByRole('button', { name: 'Save payment' }));
    expect(within(plan).getByRole('alert')).toHaveTextContent('amount received');
    await user.type(within(plan).getByLabelText(/Amount received/), '210');
    await user.click(within(plan).getByRole('button', { name: 'Save payment' }));
    expect(await screen.findByText(/Payment recorded. Douala Print/)).toBeInTheDocument();
    expect(within(plan).getByText('Active')).toBeInTheDocument();
  });

  it('brings a new client on board, step by step', async () => {
    const user = await signIn('scotty@acme.com');
    await user.click(await screen.findByRole('button', { name: 'New client' }));
    const next = () => user.click(screen.getByRole('button', { name: 'Next' }));
    await user.type(await screen.findByLabelText('Company name'), 'kribi logistics');
    await next();
    expect(screen.getByRole('alert')).toHaveTextContent('already a client');
    await user.clear(screen.getByLabelText('Company name'));
    await user.type(screen.getByLabelText('Company name'), 'Nova Ltd');
    await next();
    expect(screen.getByRole('alert')).toHaveTextContent('how many people');
    await user.type(screen.getByLabelText('How many people will use EA Meet?'), '30');
    await next();
    expect(screen.getByRole('radio', { name: /^Company/ })).toBeChecked();
    expect(screen.getByText(/places free/)).toBeInTheDocument();
    await user.clear(screen.getByLabelText('Free trial, days (15 at most)'));
    await next();
    expect(screen.getByRole('alert')).toHaveTextContent('1 to 15');
    await user.type(screen.getByLabelText('Free trial, days (15 at most)'), '14');
    await next();
    await user.type(screen.getByLabelText('Admin’s name'), 'Nina Nova');
    await user.type(screen.getByLabelText('Admin’s email'), 'nina@nova.com');
    await user.type(screen.getByLabelText(/Colleagues/), 'bob@nova.com, nope');
    await next();
    expect(screen.getByRole('alert')).toHaveTextContent('“nope” is not an email address');
    await user.clear(screen.getByLabelText(/Colleagues/));
    await user.type(screen.getByLabelText(/Colleagues/), 'bob@nova.com, NINA@nova.com');
    await next();
    await user.click(screen.getByRole('button', { name: '#sales' }));
    await user.type(screen.getByLabelText('Another channel'), 'Field Team{Enter}');
    expect(screen.getByRole('button', { name: '#field-team' })).toHaveAttribute('aria-pressed', 'true');
    await next();
    expect(screen.getByText('#general, #sales, #field-team')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Create and send 2 invitations' }));
    expect(await screen.findByRole('heading', { name: 'Nova Ltd is ready' })).toBeInTheDocument();
    expect(screen.getByText('bob@nova.com')).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Open Nova Ltd' }));
    expect(await screen.findByRole('region', { name: 'Getting started' })).toHaveTextContent('1 of 6 steps done');
    expect((await screen.findAllByRole('button', { name: 'Send invitation again' })).length).toBe(2);
  });

  it('changes how many people one client may have in its trial, and back', async () => {
    const user = await signIn('scotty@acme.com');
    await user.click(await screen.findByRole('link', { name: 'Clients' }));
    await user.click(await screen.findByRole('button', { name: 'Atlas Studio' }));
    const plan = await screen.findByRole('region', { name: 'Plan and payment' });
    const field = await within(plan).findByLabelText('People allowed in the free trial');
    await user.clear(field);
    await user.type(field, '6');
    await user.click(within(plan).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Atlas Studio can have 6 people in its free trial.')).toBeInTheDocument();
    expect(within(plan).getByText('4 of 6')).toBeInTheDocument();
    await user.click(await within(plan).findByRole('button', { name: 'Back to the usual 25' }));
    expect(await within(plan).findByText('4 of 25')).toBeInTheDocument();
  });

  it('shows how full the shared server is, and fills in suggested prices only when asked', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const user = await signIn('scotty@acme.com');
    await user.click(await screen.findByRole('link', { name: 'Plans and payments' }));
    const server = await screen.findByRole('region', { name: 'Shared server' });
    const people = within(server).getByLabelText('Room for people');
    await user.clear(people);
    await user.type(people, '80');
    await user.click(within(server).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Shared server saved.')).toBeInTheDocument();
    let o = (await demoClientAction('overview', {})) as ConsoleOverview;
    expect(o.room.people).toBe(80);
    const says = (people: number) => attention({ ...o, room: { ...o.room, people } }, null).find((a) => a.id === 'room');
    expect(says(80)).toMatchObject({ level: 'normal', text: expect.stringMatching(/^The shared server is 86% full/) });
    expect(says(60)).toMatchObject({ level: 'high', text: expect.stringMatching(/^The shared server is full/) });
    expect(says(500)).toBeUndefined();
    // Promised is not used: two trials of 25 on a server for 50.
    expect(attention({ ...o, room: { ...o.room, people: 50, peopleGiven: 53, peopleUsed: 5 } }, null).find((a) => a.id === 'room'))
      .toMatchObject({ level: 'normal', text: expect.stringMatching(/^The server is not full: 5 of 50 places are used/) });
    expect(o.plans.every((p) => p.prices === null)).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Use these prices' }));
    expect(await screen.findByText(/Prices saved/)).toBeInTheDocument();
    o = (await demoClientAction('overview', {})) as ConsoleOverview;
    expect(o.plans.map((p) => p.prices)).toEqual([{ 1: 2200, 3: 2150, 6: 2100, 12: 2080 }, null]);
    expect(o.plans[0]).toMatchObject({ minPeople: 4 });
    expect(o.settings.currency).toBe('XAF');
    expect(screen.queryByRole('button', { name: 'Use these prices' })).toBeNull();
  });

  it('checks a payment a client reported, and prints the final invoice', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const user = await signIn('scotty@acme.com');
    expect(await screen.findByText(/Atlas Studio says it has paid EA-1007. Reference: MP261226.0912.A48213/)).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: 'Plans and payments' }));
    const waiting = await screen.findByRole('region', { name: 'Waiting for payment' });
    expect(within(waiting).getByLabelText('Payment reference for EA-1007')).toHaveValue('MP261226.0912.A48213');
    await user.click(within(waiting).getByRole('button', { name: 'Not found' }));
    expect(await screen.findByText('Atlas Studio was asked to check the reference.')).toBeInTheDocument();
    expect(within(waiting).queryByRole('button', { name: 'Not found' })).toBeNull();

    const mine = screen.getByRole('region', { name: 'Invoices' });
    expect(mine).toHaveTextContent('Still missing: the legal name, the taxpayer number, a way to pay.');
    await user.type(within(mine).getByLabelText('Legal name'), 'Elite Advisors');
    await user.type(within(mine).getByLabelText('Taxpayer number (NIU)'), 'M01');
    await user.type(within(mine).getByLabelText('MTN Mobile Money number'), '677');
    await user.click(within(mine).getByRole('button', { name: 'Save invoice details' }));
    expect(await screen.findByText('Invoice details saved.')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Invoices' })).toHaveTextContent('Complete.');
  });

  it('sets the rule for clients that do not pay, and prices', async () => {
    const user = await signIn('scotty@acme.com');
    await user.click(await screen.findByRole('link', { name: 'Plans and payments' }));
    const rule = await screen.findByRole('region', { name: 'Clients that don’t pay' });
    const days = within(rule).getByLabelText(/Days after/);
    await user.clear(days);
    await user.click(within(rule).getByRole('button', { name: 'Save' }));
    expect(within(rule).getByRole('alert')).toHaveTextContent('0 to 90');
    await user.type(days, '3');
    await user.click(within(rule).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/deactivated after 3 days/)).toBeInTheDocument();
    expect(((await demoClientAction('overview', {})) as ConsoleOverview).settings).toMatchObject({ autoPause: true, graceDays: 3 });
  });
});

describe('console numbers', () => {
  it('puts what is urgent first and stays quiet when all is well', async () => {
    const o = (await demoClientAction('overview', {})) as ConsoleOverview;
    const down: Instance = { lane: 'main', name: 'Production', url: 'https://x', up: false };
    const list = attention(o, [down]);
    expect(list[0].text).toBe('Production does not answer.');
    expect(list.map((a) => a.level).lastIndexOf('high')).toBeLessThan(list.findIndex((a) => a.level === 'normal'));
    expect(list.some((a) => a.text.includes('Mbalmayo Clinic’s plan ends in 5 days'))).toBe(true);
    const calm = { ...o, reports: 0, clients: o.clients.filter((c) => c.id === 'house' || c.id === 'kribi') };
    expect(attention(calm, [{ ...down, up: true }, { ...down, up: null }])).toEqual([]);
    const full = { ...calm, system: { ...calm.system, disk: { total: 100, free: 10 }, lastBackup: '2020-01-01T00:00:00Z', mail: 'none' } };
    expect(attention(full, null).map((a) => a.id)).toEqual(['disk', 'backup', 'mail']);
    expect(attention({ ...calm, myTwoStep: false }, null).map((a) => a.id)).toEqual(['two-step']);
  });
  it('rounds chart tops and makes channel names', () => {
    expect([0, 3, 7, 12, 23, 101, 2600].map(niceTop)).toEqual([4, 4, 10, 20, 25, 200, 5000]);
    expect(channelName('  Équipe Ventes! ')).toBe('equipe-ventes');
  });
});
