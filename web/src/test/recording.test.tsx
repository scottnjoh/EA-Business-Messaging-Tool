import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../App';
import type { MediaControls } from '../lib/calls';
import { PART_BYTES, recordingEnding, recordingLength, recordingName, startRecorder, canRecord, type RecordedPart } from '../lib/callRecorder';
import { DEMO_PASSWORD } from '../lib/demoBackend';
import { CallNotices, RecordButton } from '../screens/calls/CallParts';

/** A browser's recorder, as far as EA Meet uses it. */
class FakeRecorder {
  static made: FakeRecorder[] = [];
  static isTypeSupported = (t: string) => t.startsWith('audio/webm');
  state = 'inactive';
  mimeType: string;
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  opts: { mimeType: string; audioBitsPerSecond: number };
  constructor(_stream: unknown, opts: { mimeType: string; audioBitsPerSecond: number }) {
    this.opts = opts;
    this.mimeType = opts.mimeType;
    FakeRecorder.made.push(this);
  }
  start() { this.state = 'recording'; }
  stop() { this.state = 'inactive'; this.ondataavailable?.({ data: new Blob(['end']) }); this.onstop?.(); }
  /** The browser hands over what it has every few seconds. */
  give(bytes: number) { this.ondataavailable?.({ data: new Blob([new Uint8Array(bytes)]) }); }
}
const sources: { connect: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> }[] = [];
class FakeAudio {
  createMediaStreamDestination() { return { stream: {} }; }
  createMediaStreamSource() { const n = { connect: vi.fn(), disconnect: vi.fn() }; sources.push(n); return n; }
  resume() { return Promise.resolve(); }
  close() { return Promise.resolve(); }
}
const withSound = { getAudioTracks: () => [{}] } as unknown as MediaStream;
const silent = { getAudioTracks: () => [] } as unknown as MediaStream;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  FakeRecorder.made = [];
  sources.length = 0;
  vi.stubGlobal('MediaRecorder', FakeRecorder);
  vi.stubGlobal('AudioContext', FakeAudio);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('the recorder', () => {
  it('records in a format the browser has, at a size that suits voices', () => {
    expect(canRecord()).toBe(true);
    const r = startRecorder(() => {});
    expect(FakeRecorder.made[0].opts).toEqual({ mimeType: 'audio/webm;codecs=opus', audioBitsPerSecond: 24_000 });
    expect(FakeRecorder.made[0].state).toBe('recording');
    void r.stop();
    vi.stubGlobal('MediaRecorder', undefined);
    expect(canRecord()).toBe(false);
    expect(() => startRecorder(() => {})).toThrow('This browser can’t record calls.');
  });

  it('hands over one file when it stops', async () => {
    const got: RecordedPart[] = [];
    vi.useFakeTimers({ now: new Date(2026, 11, 29, 14, 5, 0) });
    const r = startRecorder((p) => got.push(p));
    FakeRecorder.made[0].give(5000);
    vi.setSystemTime(new Date(2026, 11, 29, 14, 37, 10));
    await r.stop();
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ part: 1, last: true, seconds: 32 * 60 + 10 });
    expect(got[0].blob.type).toBe('audio/webm');
    expect(got[0].blob.size).toBe(5003);
    expect(recordingName(got[0], got[0].blob.type)).toBe('Call recording 2026-12-29 14-05.webm');
    expect(recordingLength(got[0].seconds)).toBe('32 min');
    await r.stop(); // twice is once
    expect(got).toHaveLength(1);
  });

  it('saves a long call in parts, without a gap', async () => {
    const got: RecordedPart[] = [];
    const r = startRecorder((p) => got.push(p));
    FakeRecorder.made[0].give(PART_BYTES - 10);
    expect(FakeRecorder.made).toHaveLength(1);
    FakeRecorder.made[0].give(20);
    expect(FakeRecorder.made).toHaveLength(2); // the next part started
    expect(FakeRecorder.made[1].state).toBe('recording');
    expect(got.map((p) => [p.part, p.last])).toEqual([[1, false]]);
    FakeRecorder.made[1].give(100);
    await r.stop();
    expect(got.map((p) => [p.part, p.last])).toEqual([[1, false], [2, true]]);
    expect(recordingName(got[0], 'audio/webm')).toMatch(/ part 1\.webm$/);
    expect(recordingName(got[1], 'audio/mp4', 'Enregistrement d’appel')).toMatch(/^Enregistrement d’appel .* part 2\.m4a$/);
  });

  it('mixes in everyone it is given, and lets go of those who leave', async () => {
    const r = startRecorder(() => {});
    r.hear('ben', withSound);
    r.hear('cara', silent); // nothing to hear yet
    expect(sources).toHaveLength(1);
    expect(sources[0].connect).toHaveBeenCalled();
    r.hear('ben', withSound); // a new microphone replaces the old one
    expect(sources[0].disconnect).toHaveBeenCalled();
    expect(sources).toHaveLength(2);
    r.hear('ben', null);
    expect(sources[1].disconnect).toHaveBeenCalled();
    await r.stop();
    r.hear('dan', withSound); // after the end, nothing is added
    expect(sources).toHaveLength(2);
  });

  it('names lengths and formats', () => {
    expect([20, 59 * 60, 65 * 60, 2 * 3600].map(recordingLength)).toEqual(['1 min', '59 min', '1 h 05 min', '2 h 00 min']);
    expect(['audio/webm', 'audio/mp4', 'audio/webm;codecs=opus'].map(recordingEnding)).toEqual(['webm', 'm4a', 'webm']);
  });
});

describe('in the call', () => {
  const base = { media: { participants: [], quality: 'excellent', screen: null, micError: null }, details: () => '', recordingBy: [], recording: null, canRecord: true, toggleRecording: vi.fn() };
  const controls = (o: Partial<MediaControls>) => ({ ...base, ...o }) as unknown as MediaControls;

  it('tells everyone who is recording', () => {
    const { rerender } = render(<CallNotices on={controls({})} />);
    expect(screen.queryByRole('status')).toBeNull();
    rerender(<CallNotices on={controls({ recordingBy: ['b'] })} nameOf={(id) => (id === 'b' ? 'Ben Member' : undefined)} />);
    expect(screen.getByRole('status').textContent).toBe('Ben Member is recording this call (sound only).');
    rerender(<CallNotices on={controls({ recordingBy: ['b', 'x'] })} nameOf={(id) => (id === 'b' ? 'Ben Member' : undefined)} />);
    expect(screen.getByRole('status').textContent).toBe('Ben Member, Someone are recording this call (sound only).');
  });

  it('asks before it records, and stops at one press', async () => {
    const user = userEvent.setup();
    const toggle = vi.fn();
    const { rerender } = render(<RecordButton on={controls({ canRecord: false })} />);
    expect(screen.queryByRole('button')).toBeNull(); // guests, and browsers that can't
    rerender(<RecordButton on={controls({ toggleRecording: toggle })} />);
    await user.click(screen.getByRole('button', { name: 'Record this call' }));
    const ask = screen.getByRole('dialog', { name: 'Record this call?' });
    expect(ask.textContent).toMatch(/Everyone in the call sees that it is being recorded/);
    await user.click(within(ask).getByRole('button', { name: 'Cancel' }));
    expect(toggle).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Record this call' }));
    await user.click(screen.getByRole('button', { name: 'Start recording' }));
    expect(toggle).toHaveBeenCalledTimes(1);
    rerender(<><RecordButton on={controls({ toggleRecording: toggle, recording: 1 })} /><CallNotices on={controls({ toggleRecording: toggle, recording: 1 })} /></>);
    expect(screen.getByRole('status').textContent).toMatch(/You are recording this call \(sound only\)\. Everyone in the call is told\./);
    await user.click(screen.getAllByRole('button', { name: 'Stop recording' })[0]);
    expect(toggle).toHaveBeenCalledTimes(2);
  });

  it('saves the recording in the chat of the call', async () => {
    window.location.hash = '#/login';
    const user = userEvent.setup();
    render(<App />);
    await user.type(await screen.findByLabelText('Work email'), 'scotty@acme.com');
    await user.type(screen.getByLabelText('Password'), DEMO_PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await user.click(await screen.findByRole('button', { name: /Join huddle · 5/ }));
    const stage = await screen.findByRole('main', { name: 'Call: #product-launch huddle' });
    await user.click(await within(stage).findByRole('button', { name: 'Record this call' }));
    await user.click(screen.getByRole('button', { name: 'Start recording' }));
    expect(await within(stage).findByText(/You are recording this call/)).toBeInTheDocument();
    await user.click(within(stage).getByRole('button', { name: 'End call' })); // leaving ends the recording too
    const card = await screen.findByRole('complementary', { name: 'Call recordings' });
    expect(await within(card).findByText('The recording is saved')).toBeInTheDocument();
    expect(within(card).getByText(/^Call recording \d{4}-\d\d-\d\d \d\d-\d\d\.webm$/)).toBeInTheDocument();
    await user.click(within(card).getByRole('button', { name: 'OK' }));
    expect(screen.queryByRole('complementary', { name: 'Call recordings' })).toBeNull();
    // It is a message with a sound file in that channel, and so on the Files page.
    await user.click(screen.getAllByRole('button', { name: 'Files' })[0]);
    expect((await screen.findAllByText(/^Call recording \d{4}-\d\d-\d\d \d\d-\d\d\.webm$/)).length).toBeGreaterThan(0);
  });
});
