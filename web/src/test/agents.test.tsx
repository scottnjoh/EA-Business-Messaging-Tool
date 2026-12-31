import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConsoleApp } from '../console/ConsoleApp';
import { callProblem, demoAgents, readAgents, type AgentsReport } from '../lib/consoleAgents';
import { demoClientAction, resetDemoClients, type ConsoleOverview } from '../lib/consoleClients';
import { DEMO_PASSWORD } from '../lib/demoBackend';
import { p2pMedia, type CallReport, type Signal, type Signaling } from '../lib/p2pCalls';

beforeEach(() => { sessionStorage.clear(); resetDemoClients(); window.location.hash = ''; });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('Agents page', () => {
  it('shows each helper and the problems, for everyone or for one client', async () => {
    const user = userEvent.setup();
    render(<ConsoleApp />);
    await user.type(await screen.findByLabelText('Email'), 'scotty@acme.com');
    await user.type(screen.getByLabelText('Password'), DEMO_PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await user.click(await screen.findByRole('link', { name: 'Agents' }));
    const helpers = await screen.findByRole('region', { name: 'Agents' });
    for (const name of ['Calls', 'Emails', 'Payments', 'Files and backups', 'Client health', 'Updates']) expect(within(helpers).getByText(name)).toBeInTheDocument();
    const problems = () => screen.getByRole('region', { name: 'Problems' });
    expect(within(problems()).getByText(/lost its connection for at least 18 seconds/)).toBeInTheDocument();
    expect(within(problems()).getByText(/jean@atlas\.example/)).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Client'), 'Kribi Logistics');
    expect(window.location.hash).toBe('#/agents/kribi');
    expect(await screen.findByRole('heading', { name: 'Noticed by EA Meet at Kribi Logistics' })).toBeInTheDocument();
    expect(within(problems()).getByText(/did not connect with 1 person/)).toBeInTheDocument();
    expect(within(problems()).queryByText(/jean@atlas/)).toBeNull();
    expect(screen.queryByText('Updates')).toBeNull();

    const ask = vi.spyOn(await import('../console/api').then((m) => m.clientsApi), 'agents');
    await user.click(screen.getByRole('button', { name: 'Check again' }));
    await waitFor(() => expect(ask).toHaveBeenCalledWith('kribi'));
    expect(await screen.findByText(/^Checked at/)).toBeInTheDocument();
  });

  it('says it works when it does, and notices a helper that stopped', async () => {
    const o = await demoClientAction('overview', {}) as ConsoleOverview;
    o.clients = o.clients.filter((c) => c.house || c.id === 'kribi');
    const base = demoAgents('nobody'); // nothing went wrong
    const state = (r: Partial<AgentsReport>, sys: Partial<ConsoleOverview['system']> = {}) => {
      const x = readAgents({ ...base, ...r }, { ...o, system: { ...o.system, ...sys } }, null);
      return { by: Object.fromEntries(x.helpers.map((h) => [h.id, h.state])), ...x };
    };
    expect(state({})).toMatchObject({ problems: [], by: { calls: 'ok', emails: 'ok', payments: 'ok', files: 'ok', health: 'ok', updates: 'ok' } });
    const hours = (n: number) => new Date(Date.now() - n * 36e5).toISOString();
    expect(state({ runs: base.runs.map((r) => ({ ...r, at: hours(5) })) }).by).toMatchObject({ payments: 'problem', emails: 'problem', files: 'problem' });
    expect(state({ update: '2026-12-26 20:34 UTC: The update to abc FAILED (try 1 of 3). Trying again in five minutes.' }).problems[0].text).toMatch(/version before it is still running/);
    expect(state({}, { lastBackup: hours(60) }).by.files).toBe('problem');
    expect(state({}, { mail: 'none' }).by.emails).toBe('off');
    expect(state({ calls: { ...base.calls, calls: 0 } }).by.calls).toBe('idle');
    const files = state({ waiting: [{ companyId: 'kribi', files: 2 }] }, { bucket: { ...o.system.bucket!, waiting: 2 } }).problems;
    expect(files.map((p) => p.text)).toEqual(['2 shared files not copied to Wasabi yet. They are safe on the server.']);
    const stopped = state({ events: [{ id: '1', at: hours(1), helper: 'files', companyId: null, ok: false, kind: 'stopped', note: 'x' }] });
    expect(stopped.problems[0].text).toBe('Copying files to Wasabi stopped working. It works again now.');
  });

  it('puts a call in plain words', () => {
    expect(callProblem({ id: '1', at: '', companyId: '', guest: true, devices: ['Android'], failed: 1, cut: 18, rough: 140, noMic: false }))
      .toBe('A call did not connect with 1 person, lost its connection for at least 18 seconds and had slow or unsteady internet for 2 minutes. Reported by: Android (a guest was in the call).');
  });
});

describe('how a call went', () => {
  /** A call with one other person whose connection the test controls. */
  async function inCall() {
    vi.useFakeTimers();
    const pcs: { connectionState: string; onconnectionstatechange?: () => void }[] = [];
    vi.stubGlobal('RTCPeerConnection', class {
      connectionState = 'connecting'; signalingState = 'stable'; iceConnectionState = 'checking'; localDescription = null; remoteDescription = null;
      constructor() { pcs.push(this); }
      addTransceiver() {} addTrack() {} close() { this.connectionState = 'closed'; } restartIce() {} getTransceivers() { return []; } getSenders() { return []; }
      getStats = async () => new Map();
    });
    vi.stubGlobal('MediaStream', class { id = 's'; getTracks() { return []; } });
    vi.stubGlobal('navigator', { ...navigator, userAgent: 'test', mediaDevices: undefined });
    const sent: CallReport[] = [];
    let peers!: (ids: string[]) => void;
    let hear!: (m: Signal) => void;
    const sig: Signaling = { join: async (p, m) => { peers = p; hear = m; }, send: () => {}, report: (r) => void sent.push(r), leave: () => {} };
    const s = await p2pMedia(sig, 'me');
    const go = (ms: number) => vi.advanceTimersByTimeAsync(ms);
    return { s, sent, pcs, go, peers, hear, become: (state: string) => { pcs[0].connectionState = state; pcs[0].onconnectionstatechange?.(); } };
  }

  it('tells of a person it never connected with, once', async () => {
    const c = await inCall();
    c.peers(['me', 'you']);
    await c.go(16_000);
    window.dispatchEvent(new Event('pagehide'));
    c.s.disconnect();
    expect(c.sent).toEqual([{ seconds: 16, people: 1, failed: 1, cut: 0, rough: 0, noMic: true }]);
  });

  it('tells how long the connection was gone, but someone leaving is no cut', async () => {
    const c = await inCall();
    c.peers(['me', 'you']);
    await c.go(1000);
    c.become('connected');
    await c.go(10_000);
    c.become('disconnected');
    await c.go(12_000);
    c.become('connected');
    await c.go(4000);
    c.peers(['me']);
    c.become('disconnected');
    await c.go(30_000);
    c.s.disconnect();
    expect(c.sent).toHaveLength(1);
    expect(c.sent[0]).toMatchObject({ people: 1, failed: 0 });
    expect(c.sent[0].cut).toBeGreaterThanOrEqual(10);
    expect(c.sent[0].cut).toBeLessThanOrEqual(14);
  });

  it('says nothing about a call nobody else came to, or a very short one', async () => {
    const c = await inCall();
    c.peers(['me', 'you']);
    await c.go(3000);
    c.s.disconnect();
    expect(c.sent).toEqual([]);
  });
});
