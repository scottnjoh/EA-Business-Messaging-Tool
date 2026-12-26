import type { ConnectionQuality } from './types';

/**
 * Keeps a call understandable on a slow or patchy line. Sound needs little (about 40 kbps each
 * way), video a lot, and left alone the browser lets the camera crowd out the sound. So sound goes
 * first: the camera uses no more than the picture needs, and stops while the line can't carry both.
 */

/** What the line to one person looked like in the last moments. */
export interface LineReading {
  /** What the browser thinks it can send, in kbps. Not every browser says. */
  kbps: number | null;
  /** Share of sound that got lost on the way to them, and to you (0 to 1). */
  lossOut: number;
  lossIn: number;
  /** There and back, in ms. */
  rtt: number;
}

export const LINE_MS = 2000;
/** Wait this long before trying video again; twice as long each time it was too early. */
const RETRY_MS = 20_000;
const RETRY_MAX_MS = 160_000;
/** Video comes back small at first, so that being wrong hardly disturbs the sound. */
const TRIAL_MS = 8000;

export type Camera = 'on' | 'trial' | 'paused';

/** Decides when the camera must stop for the sound, and when to try it again. */
export function lineGuard() {
  let camera: Camera = 'on';
  let bad = 0;
  let since = 0;
  let retry = RETRY_MS;
  return {
    get camera() { return camera; },
    get paused() { return camera === 'paused'; },
    feed(r: LineReading, now: number): Camera {
      const struggling = r.lossOut > 0.1 || r.rtt > 900 || (r.kbps !== null && r.kbps < 60);
      bad = struggling ? bad + 1 : 0;
      if (camera === 'paused') {
        if (now - since >= retry && r.lossOut < 0.05 && r.rtt < 600) {
          camera = 'trial';
          since = now;
        }
      } else if (camera === 'trial' ? struggling : bad >= 2 || r.lossOut > 0.3) {
        // It was fine for a good while: start again with the short wait.
        retry = !since || now - since > 60_000 ? RETRY_MS : Math.min(retry * 2, RETRY_MAX_MS);
        camera = 'paused';
        since = now;
      } else if (camera === 'trial' && now - since >= TRIAL_MS) camera = 'on';
      return camera;
    },
  };
}

/** In one word, for the call screen. */
export function lineQuality(r: LineReading | null, low: boolean): ConnectionQuality {
  if (!r) return 'excellent';
  const loss = Math.max(r.lossIn, r.lossOut);
  if (low || loss > 0.08 || r.rtt > 700) return 'poor';
  return loss > 0.03 || r.rtt > 350 ? 'good' : 'excellent';
}

type Stat = Record<string, number | string | boolean | undefined>;

/** Reads the line from the browser's own counters. */
export function lineReader(pc: RTCPeerConnection) {
  let got = 0;
  let lost = 0;
  return async (): Promise<LineReading> => {
    const r: LineReading = { kbps: null, lossOut: 0, lossIn: 0, rtt: 0 };
    const report = await pc.getStats();
    report.forEach((s: Stat) => {
      if (s.type === 'candidate-pair' && s.nominated && s.state === 'succeeded') {
        if (typeof s.availableOutgoingBitrate === 'number') r.kbps = Math.round(s.availableOutgoingBitrate / 1000);
        r.rtt = Math.max(r.rtt, Math.round(Number(s.currentRoundTripTime ?? 0) * 1000));
      }
      if (s.kind !== 'audio') return;
      if (s.type === 'remote-inbound-rtp') r.lossOut = Math.max(0, Number(s.fractionLost ?? 0));
      if (s.type === 'inbound-rtp') {
        const g = Number(s.packetsReceived ?? 0);
        const l = Number(s.packetsLost ?? 0);
        const more = Math.max(0, l - lost);
        r.lossIn = more / Math.max(1, more + g - got);
        got = g;
        lost = l;
      }
    });
    return r;
  };
}

/** How much each kind may send to one person, in bits a second. More people means more copies to send. */
export function limits(people: number, camera: Camera) {
  return {
    mic: camera === 'on' ? 32_000 : 16_000,
    cam: camera !== 'on' ? 60_000 : people <= 1 ? 700_000 : people <= 3 ? 400_000 : 250_000,
    screen: people <= 1 ? 1_500_000 : 900_000,
  };
}

/** Sets a sender's limits, only when they change. Before the call is set up there is nothing to set yet: it is tried again. */
export async function limitSender(sender: RTCRtpSender | undefined, maxBitrate: number, active = true, sound = false) {
  if (!sender?.track || !sender.getParameters) return;
  try {
    const p = sender.getParameters();
    const e = p.encodings?.[0] as (RTCRtpEncodingParameters & { adaptivePtime?: boolean }) | undefined;
    if (!e || (e.maxBitrate === maxBitrate && e.active === active)) return;
    e.maxBitrate = maxBitrate;
    e.active = active;
    if (sound) {
      e.priority = 'high';
      e.adaptivePtime = true; // fewer, longer packets when the line is slow
    }
    await sender.setParameters(p);
  } catch {
    /* an older browser, or the call was just being set up again */
  }
}

/** Asks the others to send almost nothing while they are silent, which halves what a talk uses. */
export const quietWhenSilent = (sdp: string) => sdp.replace(/useinbandfec=1(?!;usedtx)/g, 'useinbandfec=1;usedtx=1');

const LAST = 'ea-last-call';
/** The last call's details stay on this device, for when someone asks afterwards why it was bad. */
export function keepLastCall(text: string) {
  try { localStorage.setItem(LAST, text); } catch { /* private window */ }
}
export function lastCall(): string | null {
  try { return localStorage.getItem(LAST); } catch { return null; }
}
