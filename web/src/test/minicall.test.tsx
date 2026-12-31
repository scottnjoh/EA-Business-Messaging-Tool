import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { MediaControls } from '../lib/calls';
import { miniPicture, type MiniMessage } from '../lib/miniCall';
import { resetPrefs, setPrefs } from '../lib/prefs';
import type { MediaState } from '../lib/types';
import { CallWindow } from '../screens/calls/CallWindow';
import { FloatButton, FloatingCall } from '../screens/calls/FloatingCall';

/** jsdom has no channel between windows. */
class Channel {
  static open = new Set<Channel>();
  onmessage: ((e: { data: MiniMessage }) => void) | null = null;
  constructor() { Channel.open.add(this); }
  postMessage(data: MiniMessage) { for (const c of [...Channel.open]) if (c !== this) c.onmessage?.({ data }); }
  close() { Channel.open.delete(this); }
}

const stream = (name: string) => ({ name }) as unknown as MediaStream;
const people = [
  { userId: 'ama', speaking: true, muted: false },
  { userId: 'me', speaking: false, muted: false },
];
const names: Record<string, string> = { ama: 'Ama Owusu', me: 'Sam N.' };
const person = (id: string) => ({ id, fullName: names[id], color: 1, avatarUrl: null });
const controls = (o: Partial<MediaControls> = {}) => ({ media: { participants: people, quality: 'good', screen: null, micError: null }, muted: false, sharing: false, toggleMute: vi.fn(), ...o }) as unknown as MediaControls;
const call = (on: MediaControls, onEnd = vi.fn(), onOpen = vi.fn()) => <FloatingCall on={on} tiles={people} meId="me" person={person} title="Ama Owusu" startedAt={null} onEnd={onEnd} onOpen={onOpen} />;

beforeEach(() => vi.stubGlobal('BroadcastChannel', Channel));
afterEach(() => {
  cleanup();
  resetPrefs();
  Channel.open.clear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('whose picture the small window shows', () => {
  const media = (o: object) => ({ participants: [], screen: null, ...o }) as unknown as MediaState;
  it('is a shared screen, then whoever speaks, then the first camera, and never your own', () => {
    const [a, b, mine, screenOf] = ['a', 'b', 'mine', 'screen'].map(stream);
    const three = [{ userId: 'me', video: mine, speaking: true }, { userId: 'a', video: a, speaking: false }, { userId: 'b', video: b, speaking: true }];
    expect(miniPicture(media({ participants: three }), 'me')).toEqual({ of: 'b', stream: b });
    expect(miniPicture(media({ participants: three.slice(0, 2) }), 'me')).toEqual({ of: 'a', stream: a });
    expect(miniPicture(media({ participants: three, screen: { userId: 'a', stream: screenOf } }), 'me')).toEqual({ of: 'a', stream: screenOf });
    expect(miniPicture(media({ participants: three.slice(0, 1), screen: { userId: 'me', stream: screenOf } }), 'me')).toBeNull();
  });
});

describe('the small window of the Windows app', () => {
  const asked: string[] = [];
  let focus: (f: boolean) => void;
  beforeEach(async () => {
    asked.length = 0;
    const handlers = new Map<number, (e: unknown) => void>();
    const listeners: Record<string, number> = {};
    let id = 0;
    vi.stubGlobal('__TAURI_INTERNALS__', {
      metadata: { currentWindow: { label: 'main' }, currentWebview: { windowLabel: 'main', label: 'main' } },
      transformCallback: (f: (e: unknown) => void) => { handlers.set(++id, f); return id; },
      invoke: async (cmd: string, a: { event: string; handler: number }) => {
        if (cmd === 'plugin:event|listen') listeners[a.event] = a.handler;
        else asked.push(cmd);
        return cmd === 'plugin:window|is_focused' ? true : null;
      },
    });
    const { startDesktop } = await import('../lib/desktop');
    startDesktop();
    await waitFor(() => expect(listeners['tauri://blur']).toBeTruthy());
    focus = (f) => act(() => handlers.get(listeners[f ? 'tauri://focus' : 'tauri://blur'])!({ payload: f }));
    focus(true);
    asked.length = 0;
  });
  const windows = () => asked.filter((c) => c.endsWith('_call_window'));

  it('opens when another program is in front, and goes when you are back or hang up', async () => {
    const { unmount } = render(call(controls()));
    focus(false);
    await waitFor(() => expect(windows()).toEqual(expect.arrayContaining(['show_call_window'])));
    focus(true);
    await waitFor(() => expect(windows().at(-1)).toBe('hide_call_window'));
    focus(false);
    await waitFor(() => expect(windows().at(-1)).toBe('show_call_window'));
    unmount();
    await waitFor(() => expect(windows().at(-1)).toBe('hide_call_window'));
    focus(true);
  });

  it('shows the call, passes on its buttons, and stays away once closed', async () => {
    const on = controls();
    const [onEnd, onOpen] = [vi.fn(), vi.fn()];
    render(call(on, onEnd, onOpen));
    focus(false);
    await waitFor(() => expect(windows().at(-1)).toBe('show_call_window'));
    render(<CallWindow />);
    expect(await screen.findByText('Ama Owusu')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Ama');
    fireEvent.click(screen.getByRole('button', { name: 'Mute' }));
    expect(on.toggleMute).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Open call' }));
    expect(onOpen).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(asked).toContain('show_window'));
    fireEvent.click(screen.getByRole('button', { name: 'Leave the call' }));
    expect(onEnd).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Hide this small window' }));
    await waitFor(() => expect(windows().at(-1)).toBe('hide_call_window'));
    const n = windows().length;
    focus(true);
    focus(false);
    await new Promise((r) => setTimeout(r, 600));
    expect(windows()).toHaveLength(n);
    focus(true);
  });

  it('can be switched off in Settings', async () => {
    setPrefs({ miniCall: false });
    render(call(controls()));
    focus(false);
    await new Promise((r) => setTimeout(r, 600));
    expect(windows()).toEqual([]);
    focus(true);
  });
});

describe('the small window of Chrome and Edge', () => {
  it('is not offered where the browser has none', () => {
    render(<>{call(controls())}<FloatButton /></>);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('opens from the button, and when the browser asks for it on another tab', async () => {
    const auto: Record<string, (() => void) | null> = {};
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { mediaSession: { setActionHandler: (a: string, f: () => void) => { auto[a] = f; } } }));
    const frame = document.body.appendChild(document.createElement('iframe'));
    const doc = frame.contentDocument!;
    let gone = () => {};
    const win = { document: doc, focus: vi.fn(), close: vi.fn(() => gone()), addEventListener: (_: string, f: () => void) => { gone = f; } };
    const requestWindow = vi.fn(async () => win);
    vi.stubGlobal('documentPictureInPicture', { window: null, requestWindow });
    vi.stubGlobal('focus', vi.fn());
    const on = controls();
    render(<>{call(on)}<FloatButton /></>);
    fireEvent.click(screen.getByRole('button', { name: /small window/i }));
    await waitFor(() => expect(doc.body.textContent).toContain('Ama Owusu'));
    fireEvent.click([...doc.querySelectorAll('button')].find((b) => b.textContent === 'Mute')!);
    expect(on.toggleMute).toHaveBeenCalledTimes(1);
    fireEvent.click([...doc.querySelectorAll('button')].find((b) => b.textContent === 'Open call')!);
    await waitFor(() => expect(doc.body.textContent).toBe(''));
    await act(async () => auto.enterpictureinpicture!());
    expect(requestWindow).toHaveBeenCalledTimes(2);
    cleanup();
    frame.remove();
  });
});
