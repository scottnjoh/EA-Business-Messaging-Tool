import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import type { CallNow } from '../lib/callSounds';
import type { LiveParticipant, MediaState } from '../lib/types';

const heard: string[] = [];
vi.mock('../lib/sounds', () => ({
  play: (name: string) => { heard.push(name); return () => {}; },
  ringOn: (name: string) => { heard.push(`${name}…`); return () => { heard.push(`${name} stops`); }; },
}));

// The test set-up has already loaded the app with its real sounds: load these two again.
vi.resetModules();
const { useCallSounds } = await import('../lib/callSounds');
const { resetPrefs, setPrefs } = await import('../lib/prefs');

const person = (userId: string, o: Partial<LiveParticipant> = {}): LiveParticipant => ({ userId, speaking: false, muted: false, link: 'connected', ...o });
const media = (...others: LiveParticipant[]) => ({ participants: [person('me', { link: undefined }), ...others] }) as unknown as MediaState;
const idle: CallNow = { callId: null, meId: 'me', media: null, muted: false, speaker: true, calling: false };

beforeEach(() => { heard.length = 0; vi.useFakeTimers(); });
afterEach(() => { cleanup(); resetPrefs(); vi.useRealTimers(); });

function call() {
  let now = idle;
  const r = renderHook((p: CallNow) => useCallSounds(p), { initialProps: now });
  /** What is heard after this change, and in the time that follows. */
  return (change: Partial<CallNow>, ms = 0) => {
    heard.length = 0;
    now = { ...now, ...change };
    r.rerender(now);
    act(() => { vi.advanceTimersByTime(ms); });
    return [...heard];
  };
}

describe('the sounds of a call', () => {
  it('ring at the other end until they answer, then follow who comes and goes', () => {
    const next = call();
    expect(next({ callId: 'c1', calling: true, media: media() })).toEqual(['dial…']);
    expect(next({ media: media(person('ama', { link: 'connecting' })) })).toEqual(['dial stops']);
    expect(next({ calling: false, media: media(person('ama')) }, 4000)).toEqual(['pickup']);
    expect(next({ media: media(person('ama'), person('ben')) })).toEqual(['join']);
    expect(next({ media: media(person('ama', { hand: 5 }), person('ben')) })).toEqual(['hand']);
    expect(next({ media: media(person('ama'), person('ben')) })).toEqual([]);
    expect(next({ muted: true })).toEqual(['mic']);
    expect(next({ muted: false })).toEqual(['mic']);
    expect(next({ media: media(person('ama')) }, 2000)).toEqual(['leave']);
    expect(next({ callId: null, media: null })).toEqual(['hangup']);
  });

  it('do not announce the people who were there before you, even on a slow line', () => {
    const next = call();
    expect(next({ callId: 'c1', media: media(person('ama'), person('ben', { link: 'connecting' }), person('eve', { hand: 5 })) }, 4000)).toEqual(['pickup']);
    expect(next({ media: media(person('ama'), person('ben'), person('eve', { hand: 5 })) })).toEqual([]);
  });

  it('stay quiet when a connection is only made again', () => {
    const next = call();
    next({ callId: 'c1', media: media(person('ama')) }, 4000);
    expect(next({ media: media() }, 800)).toEqual([]);
    expect(next({ media: media(person('ama', { link: 'connecting' })) }, 3000)).toEqual([]);
    expect(next({ media: media(person('ama')) }, 3000)).toEqual([]);
  });

  it('stay quiet with the speaker off, when you hang up only once, and when turned off in Settings', () => {
    const next = call();
    next({ callId: 'c1', media: media(person('ama')) }, 4000);
    expect(next({ speaker: false, media: media(person('ama'), person('ben')) })).toEqual([]);
    expect(next({ callId: null, media: null, speaker: true })).toEqual([]);
    setPrefs({ callSounds: false });
    expect(next({ callId: 'c2', calling: true, media: media() })).toEqual([]);
    expect(next({ callId: null, media: null })).toEqual([]);
  });

  it('are off for someone who had already turned sounds off', async () => {
    localStorage.setItem('parley.prefs.v1', JSON.stringify({ sounds: false }));
    vi.resetModules(); // as when EA Meet is opened again
    expect((await import('../lib/prefs')).getPrefs().callSounds).toBe(false);
  });
});
