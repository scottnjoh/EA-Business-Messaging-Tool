/** Your camera in a call, with the background blurred if you asked for that (Settings, or your own picture in a call). */
import { getPrefs } from './prefs';

export interface Camera {
  /** What the others see. Changes when blur goes on or off. */
  readonly track: MediaStreamTrack;
  setBlur(on: boolean): Promise<void>;
  stop(): void;
}

/** Not with LiveKit (docs/CALLS.md), which opens the camera itself. */
export const canBlur = () =>
  import.meta.env.VITE_CALL_MEDIA !== 'livekit' &&
  typeof WebAssembly === 'object' && typeof HTMLCanvasElement !== 'undefined' && typeof HTMLCanvasElement.prototype.captureStream === 'function';

const NO_BLUR = 'Background blur doesn’t work on this device, so your video is off. Turn blur off in Settings, then start your video again.';

export async function openCamera(video: MediaTrackConstraints, onLost: () => void = () => {}): Promise<Camera> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser can’t use a camera.');
  const raw = (await navigator.mediaDevices.getUserMedia({ video })).getVideoTracks()[0];
  raw.addEventListener?.('ended', onLost); // unplugged, or taken by another app: not when we stop it
  let blurred: { track: MediaStreamTrack; stop(): void } | null = null;
  let stopped = false;

  const camera: Camera = {
    get track() { return blurred?.track ?? raw; },
    async setBlur(on) {
      if (on && !blurred) {
        const b = await (await import('./blur/blur')).blurTrack(raw);
        if (stopped || blurred) b.stop();
        else blurred = b;
      } else if (!on && blurred) {
        blurred.stop();
        blurred = null;
      }
    },
    stop() {
      stopped = true;
      blurred?.stop();
      raw.stop();
    },
  };
  // With blur on, nobody ever sees the room by accident: no blur means no video.
  if (getPrefs().blur && canBlur()) {
    try {
      await camera.setBlur(true);
    } catch {
      camera.stop();
      throw new Error(NO_BLUR);
    }
  }
  return camera;
}
