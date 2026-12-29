import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { keepLastCall, lineGuard, lineQuality, limitSender, limits, quietWhenSilent, type LineReading } from '../lib/callLine';
import { CallNotices, CallTiles, LastCallDetails } from '../screens/calls/CallParts';
import type { MediaControls } from '../lib/calls';

afterEach(() => { cleanup(); localStorage.clear(); });

const fine: LineReading = { kbps: 1000, lossOut: 0, lossIn: 0, rtt: 80 };
const slow: LineReading = { kbps: 64, lossOut: 0.2, lossIn: 0, rtt: 400 };

describe('a slow line', () => {
  it('pauses the camera for the sound, but not for one bad moment', () => {
    const g = lineGuard();
    expect(g.feed(slow, 2000)).toBe('on');
    expect(g.feed(fine, 4000)).toBe('on');
    expect(g.feed(slow, 6000)).toBe('on');
    expect(g.feed(slow, 8000)).toBe('paused');
    // Very bad: at once.
    expect(lineGuard().feed({ ...slow, lossOut: 0.5 }, 2000)).toBe('paused');
  });

  it('tries video again small, then full, and waits longer when that was too early', () => {
    const g = lineGuard();
    g.feed({ ...slow, lossOut: 0.5 }, 1000);
    expect(g.feed(fine, 20_000)).toBe('paused');
    expect(g.feed(fine, 21_000)).toBe('trial');
    expect(g.feed(slow, 23_000)).toBe('paused');
    expect(g.feed(fine, 44_000)).toBe('paused');
    expect(g.feed(fine, 63_000)).toBe('trial');
    expect(g.feed(fine, 71_000)).toBe('on');
  });

  it('is called poor, and a good one excellent', () => {
    expect(lineQuality(fine, false)).toBe('excellent');
    expect(lineQuality({ ...fine, rtt: 400 }, false)).toBe('good');
    expect(lineQuality(slow, false)).toBe('poor');
    expect(lineQuality(fine, true)).toBe('poor');
  });

  it('gives the camera less when there are more people, and the sound its place first', async () => {
    expect(limits(1, 'on').cam).toBeGreaterThan(limits(5, 'on').cam);
    const params = { encodings: [{ active: true }] as Record<string, unknown>[] };
    const sender = { track: {}, getParameters: () => params, setParameters: vi.fn(async () => {}) };
    await limitSender(sender as unknown as RTCRtpSender, 32_000, true, true);
    expect(params.encodings[0]).toMatchObject({ maxBitrate: 32_000, priority: 'high' });
    await limitSender(sender as unknown as RTCRtpSender, 32_000, true, true);
    expect(sender.setParameters).toHaveBeenCalledTimes(1);
  });

  it('asks for silence to cost nothing, once', () => {
    const sdp = quietWhenSilent('a=fmtp:111 minptime=10;useinbandfec=1\r\n');
    expect(sdp).toBe('a=fmtp:111 minptime=10;useinbandfec=1;usedtx=1\r\n');
    expect(quietWhenSilent(sdp)).toBe(sdp);
  });
});

describe('on the screen', () => {
  const on = { media: { participants: [], quality: 'poor', screen: null, micError: null, videoPaused: true }, details: () => 'x' } as unknown as MediaControls;

  it('says why the picture stopped, with a way to report it', () => {
    render(<CallNotices on={on} />);
    expect(screen.getByRole('status').textContent).toMatch(/Video is paused to keep the sound clear/);
    expect(screen.getByRole('button', { name: 'Report a problem' })).toBeInTheDocument();
    render(<CallTiles on={on} tiles={[{ userId: 'b', speaking: false, muted: false, videoPaused: true }]} meId="a" person={() => undefined} hands={[]} roleOf={() => 'Guest'} />);
    expect(screen.getByText('Video paused: slow connection')).toBeInTheDocument();
  });

  it('keeps the last call’s details for afterwards', () => {
    const { container } = render(<LastCallDetails />);
    expect(container).toBeEmptyDOMElement();
    keepLastCall('line: lost 20%');
    render(<LastCallDetails />);
    expect(screen.getByText(/Was your last call bad/)).toBeInTheDocument();
  });
});
