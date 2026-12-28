import { steadyInterval } from './steadyTimer';
import type { MediaState, Profile } from './types';

/**
 * The small floating call window, shown while you use another program during a call.
 *
 * In Chrome and Edge it is a "picture-in-picture" window that belongs to the page. In the
 * Windows app it is a second window (call.html): the call itself stays in the main window,
 * which sends the small one what to show, and gets back which button was pressed.
 */

export interface MiniPerson { id: string; fullName: string; color: Profile['color']; avatarUrl: string | null; speaking: boolean; muted: boolean }

export interface MiniView {
  title: string;
  startedAt: string | null;
  /** The others first, you last. */
  people: MiniPerson[];
  muted: boolean;
  /** You are sharing your screen. */
  sharing: boolean;
  /** Said instead of who is speaking, when the connection is in trouble. */
  trouble: string | null;
  /** Whose picture is shown, when there is one. */
  picture: string | null;
}

export type MiniAction = 'mute' | 'back' | 'end' | 'close';

export type MiniMessage = { t: 'view'; view: MiniView } | { t: 'frame'; image: Blob | null } | { t: 'hello' } | { t: 'do'; action: MiniAction };

/** Between the two windows of the Windows app. Only pages of EA Meet itself can listen. */
export const miniChannel = () => new BroadcastChannel('eameet.call-window');

/** What to show in the small window: a screen someone shares with you, else whoever speaks on camera, else the first camera. */
export function miniPicture(media: MediaState | null, me: string): { of: string; stream: MediaStream } | null {
  if (!media) return null;
  if (media.screen?.stream && media.screen.userId !== me) return { of: media.screen.userId, stream: media.screen.stream };
  const onCamera = media.participants.filter((p) => p.userId !== me && p.video);
  const p = onCamera.find((x) => x.speaking) ?? onCamera[0];
  return p ? { of: p.userId, stream: p.video! } : null;
}

const FRAME_MS = 100;
const FRAME_WIDTH = 480;

/** Sends a stream to the other window as small pictures, about ten a second: a live stream can't leave its window. */
export function sendPictures(stream: MediaStream, send: (image: Blob) => void): () => void {
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.srcObject = stream;
  void video.play()?.catch(() => {});
  const canvas = document.createElement('canvas');
  const g = canvas.getContext('2d');
  let busy = false;
  let stopped = false;
  const stop = steadyInterval(() => {
    if (busy || !g || !video.videoWidth) return;
    const scale = Math.min(1, FRAME_WIDTH / video.videoWidth);
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    g.drawImage(video, 0, 0, canvas.width, canvas.height);
    busy = true;
    canvas.toBlob((b) => {
      busy = false;
      if (b && !stopped) send(b);
    }, 'image/jpeg', 0.7);
  }, FRAME_MS);
  return () => {
    stopped = true;
    stop();
    video.srcObject = null;
  };
}

// ---------------------------------------------------------------- Chrome and Edge

interface PipApi { window: Window | null; requestWindow(o: { width: number; height: number }): Promise<Window> }
const pipApi = () => (window as unknown as { documentPictureInPicture?: PipApi }).documentPictureInPicture;

/** Chrome and Edge on a computer. */
export const canFloat = (): boolean => typeof window !== 'undefined' && !!pipApi();

/** Opens the browser's floating window, looking like EA Meet. */
export async function openFloating(): Promise<Window> {
  const w = await pipApi()!.requestWindow({ width: 340, height: 236 });
  const to = w.document;
  to.documentElement.lang = document.documentElement.lang;
  to.title = 'EA Meet';
  to.body.className = 'mini-body';
  for (const n of document.querySelectorAll('style, link[rel="stylesheet"]')) to.head.append(to.importNode(n, true));
  return w;
}
