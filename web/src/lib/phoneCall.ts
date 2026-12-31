/**
 * Calls on a phone. A phone's browser decides what a call may do once you leave EA Meet:
 * - the screen is kept on during a call, so the phone doesn't lock by itself and cut it;
 * - Android (Chrome): a small picture of the call can float on top of other apps;
 * - an iPhone turns off the microphone of an app added to the home screen as soon as it is
 *   in the background, and has no floating picture there. Safari keeps both. (docs/CALLS.md)
 */
import { inDesktopApp } from './desktop';
import { tr } from './i18n';
import { detectPlatform, runningAsApp } from './install';
import type { MiniView } from './miniCall';
import { steadyInterval } from './steadyTimer';

/** EA Meet added to an iPhone's or iPad's home screen. */
export const iphoneApp = (): boolean => typeof navigator !== 'undefined' && !inDesktopApp() && detectPlatform() === 'ios' && runningAsApp();

/** Keeps the screen on until the returned function is called. Does nothing where the browser can't. */
export function keepScreenOn(): () => void {
  const api = (navigator as { wakeLock?: { request(type: 'screen'): Promise<{ release(): Promise<void> }> } }).wakeLock;
  if (!api) return () => {};
  let lock: { release(): Promise<void> } | null = null;
  let over = false;
  const ask = () => {
    if (over || document.visibilityState !== 'visible') return;
    api.request('screen').then((l) => {
      if (over) return void l.release().catch(() => {});
      lock = l;
    }, () => { /* battery saver, or not allowed: the call goes on */ });
  };
  ask();
  document.addEventListener('visibilitychange', ask); // the phone lets go of it each time you leave
  return () => {
    over = true;
    document.removeEventListener('visibilitychange', ask);
    void lock?.release().catch(() => {});
  };
}

type PipVideo = HTMLVideoElement & { requestPictureInPicture?(): Promise<unknown>; autoPictureInPicture?: boolean };
type PipDocument = Document & { pictureInPictureEnabled?: boolean; pictureInPictureElement?: Element | null; exitPictureInPicture?(): Promise<void> };

/**
 * Can this browser float a small picture of the call on top of other apps? Phones with
 * Chrome, and Safari. Not where the larger window of miniCall.ts exists, and not on an
 * iPhone's home screen, where the phone refuses it.
 */
export function canFloatVideo(): boolean {
  if (typeof document === 'undefined' || inDesktopApp() || iphoneApp()) return false;
  if ('documentPictureInPicture' in window) return false;
  return (document as PipDocument).pictureInPictureEnabled === true && typeof HTMLVideoElement !== 'undefined' && 'requestPictureInPicture' in HTMLVideoElement.prototype;
}

const font = (px: number) => `600 ${px}px Archivo, system-ui, sans-serif`;
const W = 480;
const H = 300;
const clock = (since: string | null): string => {
  if (!since) return '';
  const s = Math.max(0, Math.floor((Date.now() - new Date(since).getTime()) / 1000));
  const two = (n: number) => String(n).padStart(2, '0');
  return s >= 3600 ? `${Math.floor(s / 3600)}:${two(Math.floor((s % 3600) / 60))}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`;
};
const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('');

/** Draws the call as a picture: the camera or screen you'd see, or who speaks, with the name and the time. */
export function drawCall(g: CanvasRenderingContext2D, view: MiniView, picture: HTMLVideoElement | null): void {
  g.fillStyle = '#1F2228';
  g.fillRect(0, 0, W, H);
  const others = view.people.slice(0, -1);
  const who = others.find((p) => p.speaking) ?? others[0] ?? view.people[0];
  if (picture?.videoWidth) {
    const scale = Math.max(W / picture.videoWidth, H / picture.videoHeight);
    const [w, h] = [picture.videoWidth * scale, picture.videoHeight * scale];
    g.drawImage(picture, (W - w) / 2, (H - h) / 2, w, h);
  } else if (who) {
    g.beginPath();
    g.arc(W / 2, 112, 58, 0, Math.PI * 2);
    g.fillStyle = '#D9594C';
    g.fill();
    if (who.speaking) { g.lineWidth = 6; g.strokeStyle = '#F5B8B0'; g.stroke(); }
    g.fillStyle = '#fff';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = font(46);
    g.fillText(initials(who.fullName), W / 2, 115);
    g.font = font(22);
    g.fillText(who.fullName.slice(0, 30), W / 2, 200, W - 40);
  }
  g.fillStyle = 'rgba(20,22,26,.78)';
  g.fillRect(0, H - 56, W, 56);
  g.textBaseline = 'middle';
  g.fillStyle = '#fff';
  g.font = font(20);
  g.textAlign = 'left';
  g.fillText((view.trouble ?? view.title).slice(0, 28), 18, H - 28, W - 130);
  g.textAlign = 'right';
  g.fillText(clock(view.startedAt), W - 18, H - 28);
  if (view.muted) {
    const text = tr('Microphone off');
    g.font = font(17);
    const w = g.measureText(text).width + 28;
    g.fillStyle = '#C2473B';
    g.beginPath();
    const round = (g as CanvasRenderingContext2D & { roundRect?(x: number, y: number, w: number, h: number, r: number): void }).roundRect;
    if (round) round.call(g, W - w - 14, 14, w, 34, 17);
    else g.rect(W - w - 14, 14, w, 34);
    g.fill();
    g.fillStyle = '#fff';
    g.textAlign = 'center';
    g.fillText(text, W - 14 - w / 2, 32);
  }
}

export interface VideoFloat {
  /** Asks the phone for the small picture. Must follow a tap. */
  open(): Promise<void>;
  update(view: MiniView, picture: MediaStream | null): void;
  close(): void;
}

/** The small picture of the call, kept ready so that one tap can float it. */
export function videoFloat(on: { mute(): void; end(): void }): VideoFloat {
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const g = canvas.getContext('2d');
  const video = document.createElement('video') as PipVideo;
  video.muted = true;
  video.playsInline = true;
  video.setAttribute('aria-hidden', 'true');
  video.style.cssText = 'position:fixed;left:0;bottom:0;width:2px;height:2px;opacity:0;pointer-events:none';
  try { video.autoPictureInPicture = true; } catch { /* not in this browser */ }
  const stream = (canvas as HTMLCanvasElement & { captureStream?(fps?: number): MediaStream }).captureStream?.(5) ?? null;
  video.srcObject = stream;
  document.body.append(video);
  const play = () => void video.play()?.catch(() => {});

  let view: MiniView | null = null;
  const camera = document.createElement('video');
  camera.muted = true;
  camera.playsInline = true;
  const draw = () => { if (g && view) drawCall(g, view, camera.srcObject ? camera : null); };
  const floating = () => (document as PipDocument).pictureInPictureElement === video;
  // Slow while nobody sees it, to spare the battery.
  let stop = steadyInterval(draw, 1000);
  const pace = () => { stop(); stop = steadyInterval(draw, floating() ? 250 : 1000); };
  video.addEventListener('enterpictureinpicture', pace);
  video.addEventListener('leavepictureinpicture', pace);

  const session = navigator.mediaSession as { setActionHandler(a: string, f: (() => void) | null): void; setMicrophoneActive?(on: boolean): void } | undefined;
  const handle = (a: string, f: (() => void) | null) => { try { session?.setActionHandler(a, f); } catch { /* this phone has no such button */ } };
  const open = async () => {
    draw();
    play();
    if (!video.requestPictureInPicture) throw new Error('This browser can’t show the small window.');
    try {
      await video.requestPictureInPicture();
    } catch {
      throw new Error('This browser can’t show the small window. The call goes on.');
    }
  };
  handle('togglemicrophone', on.mute);
  handle('hangup', on.end);
  handle('enterpictureinpicture', () => void open().catch(() => {}));
  play();

  return {
    open,
    update(v, picture) {
      view = v;
      if (camera.srcObject !== picture) {
        camera.srcObject = picture;
        if (picture) void camera.play()?.catch(() => {});
      }
      try { session?.setMicrophoneActive?.(!v.muted); } catch { /* not in this browser */ }
      draw();
    },
    close() {
      stop();
      for (const a of ['togglemicrophone', 'hangup', 'enterpictureinpicture']) handle(a, null);
      if (floating()) void (document as PipDocument).exitPictureInPicture?.().catch(() => {});
      stream?.getTracks().forEach((t) => t.stop());
      video.srcObject = null;
      camera.srcObject = null;
      video.remove();
    },
  };
}
