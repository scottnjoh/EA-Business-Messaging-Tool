import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { canFloatVideo, iphoneApp, keepScreenOn, videoFloat } from '../lib/phoneCall';
import type { MiniView } from '../lib/miniCall';
import { FloatButton, FloatNotice } from '../screens/calls/FloatingCall';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1';
const ANDROID = 'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36';
const view: MiniView = { title: 'Ama Owusu', startedAt: null, people: [{ id: 'a', fullName: 'Ama Owusu', color: 1, avatarUrl: null, speaking: true, muted: false }, { id: 'me', fullName: 'Me', color: 2, avatarUrl: null, speaking: false, muted: false }], muted: false, sharing: false, trouble: null, picture: null };

const as = (ua: string, standalone = false) => {
  vi.stubGlobal('navigator', Object.create(navigator, { userAgent: { value: ua }, maxTouchPoints: { value: 5 }, standalone: { value: standalone } }));
};
/** A phone's browser that can float a video. */
const withPicture = (request: () => Promise<unknown>) => {
  Object.defineProperty(document, 'pictureInPictureEnabled', { value: true, configurable: true });
  Object.defineProperty(HTMLVideoElement.prototype, 'requestPictureInPicture', { value: request, configurable: true, writable: true });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
};

beforeEach(() => { localStorage.clear(); });
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete (document as unknown as Record<string, unknown>).pictureInPictureEnabled;
  delete (HTMLVideoElement.prototype as unknown as Record<string, unknown>).requestPictureInPicture;
});

describe('the screen during a call', () => {
  it('stays on, is asked for again when you come back, and is let go at the end', async () => {
    const release = vi.fn().mockResolvedValue(undefined);
    const request = vi.fn().mockResolvedValue({ release });
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { wakeLock: { request } }));
    const stop = keepScreenOn();
    expect(request).toHaveBeenCalledWith('screen');
    await Promise.resolve();
    document.dispatchEvent(new Event('visibilitychange')); // back from another app
    expect(request).toHaveBeenCalledTimes(2);
    await Promise.resolve();
    stop();
    expect(release).toHaveBeenCalled();
    document.dispatchEvent(new Event('visibilitychange'));
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('does nothing where the browser can’t, or refuses', () => {
    expect(() => keepScreenOn()()).not.toThrow();
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { wakeLock: { request: () => Promise.reject(new Error('battery saver')) } }));
    expect(() => keepScreenOn()()).not.toThrow();
  });
});

describe('the small picture on a phone', () => {
  it('is offered by Chrome on Android and by Safari, not on an iPhone’s home screen', () => {
    expect(canFloatVideo()).toBe(false); // this browser can't float anything
    withPicture(() => Promise.resolve());
    as(ANDROID);
    expect([canFloatVideo(), iphoneApp()]).toEqual([true, false]);
    as(IPHONE);
    expect([canFloatVideo(), iphoneApp()]).toEqual([true, false]); // Safari
    as(IPHONE, true);
    expect([canFloatVideo(), iphoneApp()]).toEqual([false, true]); // added to the home screen
  });

  it('floats at one tap, answers the phone’s own buttons, and tidies up', async () => {
    const request = vi.fn().mockResolvedValue(undefined);
    withPicture(request);
    const handlers = new Map<string, (() => void) | null>();
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { mediaSession: { setActionHandler: (a: string, f: (() => void) | null) => handlers.set(a, f), setMicrophoneActive: vi.fn() } }));
    const on = { mute: vi.fn(), end: vi.fn() };
    const f = videoFloat(on);
    f.update(view, null);
    expect(document.querySelectorAll('video[aria-hidden="true"]')).toHaveLength(1);
    await f.open();
    expect(request).toHaveBeenCalledTimes(1);
    handlers.get('togglemicrophone')!();
    handlers.get('hangup')!();
    expect([on.mute.mock.calls.length, on.end.mock.calls.length]).toEqual([1, 1]);
    f.close();
    expect(document.querySelectorAll('video[aria-hidden="true"]')).toHaveLength(0);
    expect(handlers.get('hangup')).toBeNull();
  });

  it('has a button on the phone’s call screen, and says so when the phone refuses', async () => {
    as(ANDROID);
    withPicture(() => Promise.reject(new Error('NotAllowedError')));
    const { FloatingCall } = await import('../screens/calls/FloatingCall');
    const on = { media: null, muted: false, sharing: false, toggleMute: vi.fn() } as never;
    render(<><FloatingCall on={on} tiles={[]} meId="me" person={() => undefined} title="Ama Owusu" startedAt={null} onEnd={vi.fn()} /><FloatNotice /><FloatButton phone /></>);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Small window on top of your other apps' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('This browser can’t show the small window. The call goes on.');
  });

  it('has no button where nothing can float', () => {
    render(<FloatButton phone />);
    expect(screen.queryByRole('button')).toBeNull();
  });
});
