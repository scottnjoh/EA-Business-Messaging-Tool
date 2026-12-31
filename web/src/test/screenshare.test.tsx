import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../App';
import { DEMO_PASSWORD } from '../lib/demoBackend';
import { DEMO_WORKSPACE_ID, createDemoChat, seedAccess } from '../lib/demoChat';
import { createDemoCalls } from '../lib/demoCalls';
import { canShareSound, shareCancelled, shareOptions, surfaceTitle } from '../lib/screenShare';

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  window.location.hash = '#/login';
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** A stand-in for the browser's screen picker (jsdom has none). */
function fakeDisplayMedia(surface = 'window') {
  const ended: (() => void)[] = [];
  const track = { getSettings: () => ({ displaySurface: surface }), addEventListener: (_: string, f: () => void) => ended.push(f), stop: vi.fn() };
  const stream = { getVideoTracks: () => [track], getTracks: () => [track] };
  vi.stubGlobal('navigator', { ...navigator, mediaDevices: { getDisplayMedia: vi.fn(async () => stream) } });
  return { track, end: () => ended.forEach((f) => f()) };
}

describe('screen share helpers', () => {
  it('names what is being shared', () => {
    const t = (displaySurface: string) => ({ getSettings: () => ({ displaySurface }) }) as unknown as MediaStreamTrack;
    expect(surfaceTitle(t('monitor'))).toBe('Entire screen');
    expect(surfaceTitle(t('window'))).toBe('A window');
    expect(surfaceTitle(t('browser'))).toBe('A browser tab');
    expect(surfaceTitle(undefined)).toBe('');
  });

  it('treats closing the picker as a cancel, not an error', () => {
    expect(shareCancelled(Object.assign(new Error('x'), { name: 'NotAllowedError' }))).toBe(true);
    expect(shareCancelled(new Error('boom'))).toBe(false);
  });
});

describe('the computer’s sound', () => {
  const browser = (...known: string[]) => vi.stubGlobal('navigator', { ...navigator, userAgent: 'Chrome', maxTouchPoints: 0, mediaDevices: { getDisplayMedia: vi.fn(), getSupportedConstraints: () => Object.fromEntries(known.map((k) => [k, true])) } });

  it('is never asked for unless you choose it, and never holds the call’s own voices', () => {
    browser('suppressLocalAudioPlayback', 'restrictOwnAudio');
    expect(shareOptions(false).audio).toBe(false);
    expect(shareOptions(true)).toMatchObject({ audio: { restrictOwnAudio: true, echoCancellation: false }, systemAudio: 'include' });
    browser('suppressLocalAudioPlayback'); // can't leave the call out: only a tab's sound
    expect(shareOptions(true)).toMatchObject({ systemAudio: 'exclude' });
  });

  it('is offered only where the browser can share it', () => {
    browser('suppressLocalAudioPlayback');
    expect(canShareSound()).toBe(true);
    browser();
    expect(canShareSound()).toBe(false);
  });

  it('is off when you start sharing, also the next time', async () => {
    fakeDisplayMedia('monitor');
    Object.assign(navigator.mediaDevices, { getSupportedConstraints: () => ({ suppressLocalAudioPlayback: true }) });
    const calls = createDemoCalls('u-sn', createDemoChat('u-sn', DEMO_WORKSPACE_ID, seedAccess(() => false)));
    const media = await calls.connect(await calls.startCall('d-ao'));
    await media.startScreenShare();
    expect(media.state().screenSound).toBe(false);
    await media.setShareSound!(true);
    expect(media.state().screenSound).toBe(true);
    await media.stopScreenShare();
    await media.startScreenShare();
    expect(media.state().screenSound).toBe(false);
    media.disconnect();
  });
});

describe('demo screen sharing', () => {
  it('shares, shows you as the presenter, and stops (also from the browser’s own Stop button)', async () => {
    const fake = fakeDisplayMedia('window');
    const calls = createDemoCalls('u-sn', createDemoChat('u-sn', DEMO_WORKSPACE_ID, seedAccess(() => false)));
    const id = await calls.startCall('d-ao');
    const media = await calls.connect(id);
    expect(media.state().screen).toBeNull();
    await media.startScreenShare();
    expect(media.state().screen).toMatchObject({ userId: 'u-sn', title: 'A window' });
    fake.end(); // the person pressed the browser's "Stop sharing"
    expect(media.state().screen).toBeNull();
    await media.startScreenShare();
    await media.stopScreenShare();
    expect(media.state().screen).toBeNull();
    expect(fake.track.stop).toHaveBeenCalled();
    media.disconnect();
  });

  it('tells phone users their browser can’t share the screen', async () => {
    fakeDisplayMedia('monitor');
    vi.stubGlobal('navigator', { ...navigator, userAgent: 'Mozilla/5.0 (Linux; Android 14) Mobile', mediaDevices: { getDisplayMedia: vi.fn() } });
    const calls = createDemoCalls('u-sn', createDemoChat('u-sn', DEMO_WORKSPACE_ID, seedAccess(() => false)));
    const media = await calls.connect(await calls.startCall('d-ao'));
    await expect(media.startScreenShare()).rejects.toThrow(/Phone browsers can’t share your screen/);
    media.disconnect();
  });

  it('explains when the browser cannot share screens', async () => {
    vi.stubGlobal('navigator', { ...navigator, mediaDevices: {} });
    const calls = createDemoCalls('u-sn', createDemoChat('u-sn', DEMO_WORKSPACE_ID, seedAccess(() => false)));
    const media = await calls.connect(await calls.startCall('d-ao'));
    await expect(media.startScreenShare()).rejects.toThrow(/can’t share screens/);
    media.disconnect();
  });
});

describe('demo video', () => {
  it('turns your camera on and off, and stops it when you leave', async () => {
    const track = { stop: vi.fn() };
    const stream = { getTracks: () => [track], getVideoTracks: () => [track] };
    const getUserMedia = vi.fn(async () => stream);
    vi.stubGlobal('navigator', { ...navigator, mediaDevices: { getUserMedia } });
    vi.stubGlobal('MediaStream', class { list: unknown[]; constructor(list: unknown[]) { this.list = list; } getTracks() { return this.list; } });
    const calls = createDemoCalls('u-sn', createDemoChat('u-sn', DEMO_WORKSPACE_ID, seedAccess(() => false)));
    const media = await calls.connect(await calls.startCall('d-ao'));
    await media.setCamera(true);
    expect(getUserMedia).toHaveBeenLastCalledWith(expect.objectContaining({ video: expect.anything() }));
    expect(media.state().cameraOn).toBe(true);
    expect(media.state().participants.find((p) => p.userId === 'u-sn')?.video?.getTracks()).toEqual([track]);
    await media.setCamera(false);
    expect(media.state().cameraOn).toBe(false);
    expect(track.stop).toHaveBeenCalledTimes(1);
    await media.setCamera(true);
    media.disconnect();
    expect(track.stop).toHaveBeenCalledTimes(2);
  });
});

describe('screen share view', () => {
  it('shows the presenter’s screen with the people as a row', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.type(await screen.findByLabelText('Work email'), 'scotty@acme.com');
    await user.type(screen.getByLabelText('Password'), DEMO_PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await user.click(await screen.findByRole('button', { name: /Join huddle · 5/ }, { timeout: 2000 }));
    const stage = await screen.findByRole('main', { name: 'Call: #product-launch huddle' });
    // Amara starts sharing the launch dashboard a few seconds in.
    const shared = await within(stage).findByRole('region', { name: 'Amara is sharing “Launch Dashboard”' }, { timeout: 8000 });
    expect(within(shared).getByRole('img', { name: /Launch Dashboard/ })).toBeInTheDocument();
    expect(within(stage).getByRole('listitem', { name: /Amara Okafor, presenting/ })).toBeInTheDocument();
    expect(within(stage).getByRole('button', { name: 'Share screen' })).toBeInTheDocument();
    expect(within(stage).getByRole('button', { name: 'Start video' })).toBeInTheDocument();
  }, 20_000);
});
