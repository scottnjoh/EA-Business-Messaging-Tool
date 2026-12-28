import { useEffect, useRef } from 'react';
import type { MediaState } from './types';
import { getPrefs } from './prefs';
import { play, ringOn, type SoundName } from './sounds';

/** People who were in the call before you all appear within this time: they didn't "join". */
const SETTLE_MS = 3000;
/** Someone whose connection is made anew disappears for a moment: they didn't "leave". */
const GONE_MS = 1500;

export interface CallNow {
  /** The call you're in; null when you're not in one. */
  callId: string | null;
  meId: string;
  media: MediaState | null;
  muted: boolean;
  /** Off: you asked to hear nothing from the call. */
  speaker: boolean;
  /** Someone you called hasn't answered yet. */
  calling: boolean;
}

/** The sounds of a call: ringing at the other end, picked up, who comes and goes, hands, your microphone, hung up. */
export function useCallSounds(now: CallNow) {
  const { callId, meId, media, muted, speaker, calling } = now;
  const call = useRef<{ id: string; since: number; picked: boolean; muted: boolean | null; speaker: boolean; early: Set<string>; here: Set<string>; hands: Set<string>; going: Map<string, number> } | null>(null);
  const sound = (name: SoundName, on = true) => { if (on && getPrefs().callSounds) play(name, { inCall: true }); };

  useEffect(() => {
    const was = call.current;
    if (was && was.id !== callId) {
      was.going.forEach((t) => window.clearTimeout(t));
      call.current = null;
      sound('hangup', was.speaker);
    }
    if (!callId) return;
    const c = (call.current ??= { id: callId, since: 0, picked: false, muted: null, speaker, early: new Set(), here: new Set(), hands: new Set(), going: new Map() });
    c.speaker = speaker;
    if (!media) return;
    c.since ||= Date.now();
    const settled = Date.now() - c.since > SETTLE_MS;

    const others = media.participants.filter((p) => p.userId !== meId);
    let joined = false;
    for (const p of others) {
      window.clearTimeout(c.going.get(p.userId));
      c.going.delete(p.userId);
      if (!settled) c.early.add(p.userId);
      if (c.here.has(p.userId) || (p.link && p.link !== 'connected')) continue;
      c.here.add(p.userId);
      // On a slow line, someone who was there first may only connect now.
      const wasFirst = c.early.delete(p.userId);
      if (!c.picked || !wasFirst) joined = true;
    }
    if (joined && !c.picked) { c.picked = true; sound('pickup', speaker); }
    else if (joined) sound('join', speaker);

    for (const id of c.here) {
      if (c.going.has(id) || others.some((p) => p.userId === id)) continue;
      c.going.set(id, window.setTimeout(() => {
        c.going.delete(id);
        c.here.delete(id);
        sound('leave', c.speaker);
      }, GONE_MS));
    }

    const hands = new Set(others.filter((p) => p.hand).map((p) => p.userId));
    if (settled && [...hands].some((id) => !c.hands.has(id))) sound('hand', speaker);
    c.hands = hands;

    if (c.muted !== null && c.muted !== muted) sound('mic', speaker);
    c.muted = muted;
  }, [callId, meId, media, muted, speaker]);

  useEffect(() => () => call.current?.going.forEach((t) => window.clearTimeout(t)), []);

  const alone = !!callId && !media?.participants.some((p) => p.userId !== meId);
  const dialling = alone && calling && speaker;
  useEffect(() => {
    if (dialling && getPrefs().callSounds) return ringOn('dial', { inCall: true });
  }, [dialling]);
}
