/**
 * Every sound EA Meet makes. They are made on the spot from the short lists of notes
 * below, so there are no audio files to load. Chosen by the owner on 28 December 2026.
 */
import { getPrefs } from './prefs';
import { steadyInterval } from './steadyTimer';

/** [start in seconds, note in half-tones from middle C, length, loudness]. */
type Note = [at: number, note: number, length: number, volume: number];
/** Struck wood, like a balafon; or a soft, round tone. */
type Voice = 'wood' | 'glow';

const SOUNDS = {
  // In a call. Quieter, because someone may be speaking.
  pickup: ['glow', 0.6, [[0, 4, 0.35, 0.8], [0.16, 11, 0.7, 1]]],
  hangup: ['wood', 0.5, [[0, 12, 0.3, 0.9], [0.1, 7, 0.3, 0.85], [0.2, 0, 0.5, 0.8]]],
  join: ['wood', 0.5, [[0, 7, 0.25, 0.6], [0.09, 14, 0.4, 0.7]]],
  leave: ['wood', 0.5, [[0, 14, 0.25, 0.6], [0.09, 7, 0.4, 0.55]]],
  lobby: ['glow', 0.6, [[0, 7, 0.3, 0.8], [0.22, 7, 0.3, 0.8], [0.44, 16, 0.6, 0.9]]],
  hand: ['wood', 0.5, [[0, 12, 0.2, 0.6], [0.07, 16, 0.2, 0.6], [0.14, 19, 0.4, 0.65]]],
  mic: ['wood', 0.5, [[0, 12, 0.1, 0.5]]],
  dial: ['wood', 0.5, [[0, 7, 0.35, 0.55], [0.35, 7, 0.35, 0.55]]],
  second: ['wood', 0.6, [[0, 12, 0.2, 0.45], [0.18, 12, 0.35, 0.45]]],
  // Outside a call.
  ring: ['wood', 0.8, [[0, 0, 0.25, 0.9], [0.15, 7, 0.25, 0.9], [0.3, 9, 0.25, 0.9], [0.45, 12, 0.3, 1], [0.75, 9, 0.25, 0.9], [0.9, 12, 0.5, 1]]],
  msg: ['wood', 0.5, [[0, 12, 0.2, 0.75], [0.09, 16, 0.35, 0.8]]],
  mention: ['wood', 0.5, [[0, 7, 0.2, 0.9], [0.09, 12, 0.2, 0.9], [0.18, 16, 0.2, 0.9], [0.27, 19, 0.45, 1]]],
  soon: ['wood', 0.5, [[0, 12, 0.3, 0.85], [0.2, 9, 0.3, 0.85], [0.4, 12, 0.3, 0.85], [0.6, 16, 0.5, 0.9]]],
} satisfies Record<string, [Voice, number, Note[]]>;
export type SoundName = keyof typeof SOUNDS;

/** What each note is made of: [times its pitch, share of its loudness, share of its length]. */
const VOICES: Record<Voice, { type: OscillatorType; volume: number; attack: number; tail(length: number): number; parts: [number, number, number][] }> = {
  wood: { type: 'sine', volume: 0.42, attack: 0.002, tail: (l) => l * 0.8 + 0.1, parts: [[1, 1, 1], [3.93, 0.28, 0.22], [9.2, 0.1, 0.08]] },
  glow: { type: 'triangle', volume: 0.26, attack: 0.045, tail: (l) => l + 0.2, parts: [[1, 1, 1], [1.004, 0.6, 1], [2, 0.22, 0.7]] },
};

/** A sound the browser held back this long is no longer about now. */
const TOO_LATE_MS = 700;

let ctx: AudioContext | null = null;
let playing = 0;
let sink = '';

function context(): AudioContext | null {
  if (ctx && ctx.state !== 'closed') return ctx;
  const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return null;
  try {
    sink = '';
    return (ctx = new AC());
  } catch {
    return null; // sound is optional
  }
}

/** Phones only let a page make sounds after you touched it: use the first touch to get that right. */
export function allowSounds(): () => void {
  const events = ['pointerup', 'keydown'] as const;
  const off = () => events.forEach((e) => document.removeEventListener(e, ask, true));
  const ask = () => {
    off();
    void context()?.resume().then(rest, () => {});
  };
  events.forEach((e) => document.addEventListener(e, ask, true));
  return off;
}

/** An audio connection that plays nothing still costs battery. */
function rest() {
  if (!playing && ctx?.state === 'running') void ctx.suspend().catch(() => {});
}

function schedule(c: AudioContext, name: SoundName): () => void {
  const [voice, loudness, notes] = SOUNDS[name] as [Voice, number, Note[]];
  const v = VOICES[voice];
  const out = c.createGain();
  out.gain.value = loudness;
  out.connect(c.destination);
  const start = c.currentTime + 0.02;
  let last: OscillatorNode | null = null;
  let until = 0;
  for (const [at, note, length, volume] of notes) {
    for (const [ratio, share, short] of v.parts) {
      const o = c.createOscillator();
      const g = c.createGain();
      const from = start + at;
      const to = from + v.tail(length) * short + 0.05;
      o.type = ratio === 1 ? v.type : 'sine';
      o.frequency.value = 261.63 * 2 ** (note / 12) * ratio;
      g.gain.setValueAtTime(0.0001, from);
      g.gain.exponentialRampToValueAtTime(volume * v.volume * share, from + v.attack);
      g.gain.exponentialRampToValueAtTime(0.0001, to);
      o.connect(g).connect(out);
      o.start(from);
      o.stop(to + 0.03);
      if (to > until) { until = to; last = o; }
    }
  }
  playing += 1;
  let over = false;
  const end = () => {
    if (over) return;
    over = true;
    playing -= 1;
    out.disconnect();
    window.setTimeout(rest, 300);
  };
  last!.onended = end;
  return end;
}

/** Plays a sound once. Returns a function that cuts it short. */
export function play(name: SoundName, { inCall = false } = {}): () => void {
  const c = context();
  if (!c) return () => {};
  let stopped = false;
  let end = () => {};
  const asked = Date.now();
  void (async () => {
    try {
      // In a call, sounds come out where the voices do (your headset, say).
      const want = inCall ? getPrefs().speakerId : '';
      const s = c as AudioContext & { setSinkId?(id: string): Promise<void> };
      if (want !== sink && s.setSinkId) {
        sink = want;
        await s.setSinkId(want).catch(() => { sink = ''; });
      }
      if (c.state !== 'running') await c.resume();
      if (!stopped && Date.now() - asked < TOO_LATE_MS) end = schedule(c, name);
    } catch {
      /* sound is optional */
    }
  })();
  return () => { stopped = true; end(); };
}

const EVERY = { ring: 2000, dial: 2200, second: 5000 };

/** Rings until you call what it returns. Keeps time while EA Meet is in the background. */
export function ringOn(name: keyof typeof EVERY, opts?: { inCall?: boolean }): () => void {
  let stop = play(name, opts);
  const off = steadyInterval(() => { stop = play(name, opts); }, EVERY[name]);
  return () => { off(); stop(); };
}
