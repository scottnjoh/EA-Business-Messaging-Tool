import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { canBlur, openCamera } from '../lib/camera';
import { blurTrack, type Blurred } from '../lib/blur/blur';
import { getPrefs, setPrefs } from '../lib/prefs';
import { createDemoCalls } from '../lib/demoCalls';
import { DEMO_WORKSPACE_ID, createDemoChat, seedAccess } from '../lib/demoChat';

vi.mock('../lib/blur/blur', () => ({ blurTrack: vi.fn() }));

const track = () => ({ stop: vi.fn() }) as unknown as MediaStreamTrack;
let raw: MediaStreamTrack;
let soft: { track: MediaStreamTrack; stop: ReturnType<typeof vi.fn<() => void>> };

beforeEach(() => {
  raw = track();
  soft = { track: track(), stop: vi.fn<() => void>() };
  vi.mocked(blurTrack).mockReset().mockImplementation(async () => soft as Blurred);
  vi.stubGlobal('navigator', { ...navigator, mediaDevices: { getUserMedia: vi.fn(async () => ({ getVideoTracks: () => [raw] })) } });
  vi.stubGlobal('MediaStream', class { tracks: MediaStreamTrack[]; constructor(t: MediaStreamTrack[]) { this.tracks = t; } getTracks() { return this.tracks; } });
  Object.assign(HTMLCanvasElement.prototype, { captureStream: () => null });
  setPrefs({ blur: false });
});
afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(HTMLCanvasElement.prototype, 'captureStream');
  setPrefs({ blur: false });
});

describe('background blur', () => {
  it('is off until someone turns it on', async () => {
    localStorage.clear();
    expect(getPrefs().blur).toBe(false);
    expect((await openCamera({})).track).toBe(raw);
    expect(blurTrack).not.toHaveBeenCalled();
  });

  it('never shows the room when blur is on but doesn’t work', async () => {
    setPrefs({ blur: true });
    vi.mocked(blurTrack).mockRejectedValue(new Error('no WebAssembly'));
    await expect(openCamera({})).rejects.toThrow(/doesn’t work on this device, so your video is off/);
    expect(raw.stop).toHaveBeenCalled();
  });

  it('stops the blur and the camera together', async () => {
    setPrefs({ blur: true });
    const camera = await openCamera({});
    expect(camera.track).toBe(soft.track);
    camera.stop();
    expect(soft.stop).toHaveBeenCalled();
    expect(raw.stop).toHaveBeenCalled();
  });

  it('drops a blur that is ready only after the camera was turned off', async () => {
    let ready = (_: Blurred) => {};
    vi.mocked(blurTrack).mockImplementation(() => new Promise((r) => { ready = r; }));
    const camera = await openCamera({});
    const waiting = camera.setBlur(true);
    await vi.waitFor(() => expect(blurTrack).toHaveBeenCalled());
    camera.stop();
    ready(soft as Blurred);
    await waiting;
    expect(soft.stop).toHaveBeenCalled();
  });

  it('switches during a call without closing the camera', async () => {
    const calls = createDemoCalls('u-sn', createDemoChat('u-sn', DEMO_WORKSPACE_ID, seedAccess(() => false)));
    const media = await calls.connect(await calls.startCall('d-ao'));
    const seen = () => media.state().participants.find((p) => p.userId === 'u-sn')?.video?.getTracks()[0];
    await media.setCamera(true);
    expect(seen()).toBe(raw);
    await media.setBlur?.(true);
    expect(seen()).toBe(soft.track);
    await media.setBlur?.(false);
    expect(seen()).toBe(raw);
    expect(raw.stop).not.toHaveBeenCalled();
    media.disconnect();
    expect(raw.stop).toHaveBeenCalled();
  });

  it('is only offered where the browser can do it', () => {
    expect(canBlur()).toBe(true);
    Reflect.deleteProperty(HTMLCanvasElement.prototype, 'captureStream');
    expect(canBlur()).toBe(false);
  });
});
