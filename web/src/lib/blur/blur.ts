/**
 * Blurs what is behind you on camera. Google's MediaPipe finds the outline of the person in
 * each picture, and everything else is drawn blurred. It all happens on this device: no
 * picture leaves it unblurred, and none goes to Google. About 4 MB (14 unpacked), fetched from our own
 * server the first time blur is used (docs/CALLS.md).
 */
import type { ImageSegmenter } from '@mediapipe/tasks-vision';
import loaderUrl from '@mediapipe/tasks-vision/vision_wasm_internal.js?url';
import wasmUrl from '@mediapipe/tasks-vision/vision_wasm_internal.wasm?url';
import modelUrl from './person.tflite?url';
import { steadyInterval } from '../steadyTimer';

const FPS = 24;
/** The outline is found in a small copy of the picture: quick, and soft edges hide the difference. */
const LOOK = 256;

export interface Blurred {
  track: MediaStreamTrack;
  stop(): void;
}

let loading: Promise<ImageSegmenter> | null = null;
/** One finder for the whole app: starting it takes a second or two. */
function finder(): Promise<ImageSegmenter> {
  loading ??= (async () => {
    const { ImageSegmenter } = await import('@mediapipe/tasks-vision');
    return ImageSegmenter.createFromOptions(
      { wasmLoaderPath: loaderUrl, wasmBinaryPath: wasmUrl },
      { baseOptions: { modelAssetPath: modelUrl, delegate: 'CPU' }, runningMode: 'VIDEO', outputCategoryMask: false, outputConfidenceMasks: true });
  })().catch((e) => {
    loading = null; // try again next time
    throw e;
  });
  return loading;
}

const canvas = (width: number, height: number) => Object.assign(document.createElement('canvas'), { width, height });
const pen = (c: HTMLCanvasElement, o?: CanvasRenderingContext2DSettings) => {
  const ctx = c.getContext('2d', o);
  if (!ctx) throw new Error('no canvas');
  return ctx;
};

/** How sure the finder is (0 to 1) as how solid the person is drawn: clear inside, soft at the edge. */
export const solid = (sure: number) => Math.max(0, Math.min(1, (sure - 0.5) / 0.4));

let lastTime = 0;

/** A copy of a camera's track with the background blurred. Stopping it leaves the camera itself on. */
export async function blurTrack(camera: MediaStreamTrack): Promise<Blurred> {
  const find = await finder();
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.srcObject = new MediaStream([camera]);
  // On the page but out of sight: iPhones may stop giving pictures to a video that isn't there.
  video.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;pointer-events:none';
  video.setAttribute('aria-hidden', 'true');
  document.body.append(video);
  await video.play();

  const out = canvas(video.videoWidth || 640, video.videoHeight || 360);
  const ctx = pen(out);
  const frame = canvas(out.width, out.height);
  const frameCtx = pen(frame);
  const small = canvas(1, 1);
  const smallCtx = pen(small);
  const look = canvas(1, 1);
  const lookCtx = pen(look, { willReadFrequently: true });
  const outline = canvas(1, 1);
  const outlineCtx = pen(outline);
  // Safari's canvas has no blur of its own: shrink much further there instead.
  const shrink = 'filter' in smallCtx ? 8 : 24;
  let shape: ImageData | null = null;
  let ready = false;
  let nextLook = 0;

  /** Follows the camera's size: a phone's picture turns when the phone does. */
  const fit = () => {
    const { videoWidth: w, videoHeight: h } = video;
    if (shape && out.width === w && out.height === h) return;
    out.width = frame.width = w;
    out.height = frame.height = h;
    const k = LOOK / Math.max(w, h);
    look.width = outline.width = Math.round(w * k);
    look.height = outline.height = Math.round(h * k);
    small.width = Math.max(8, Math.round(w / shrink));
    small.height = Math.max(8, Math.round(h / shrink));
    shape = outlineCtx.createImageData(outline.width, outline.height);
    ready = false;
  };

  const findPerson = () => {
    const started = performance.now();
    lookCtx.drawImage(frame, 0, 0, look.width, look.height);
    lastTime = Math.max(lastTime + 1, started); // MediaPipe wants times that only go up
    find.segmentForVideo(look, lastTime, (r) => {
      const mask = r.confidenceMasks?.[0];
      if (!mask || !shape || mask.width !== shape.width || mask.height !== shape.height) return;
      const sure = mask.getAsFloat32Array();
      const px = shape.data;
      for (let i = 0; i < sure.length; i += 1) {
        const now = solid(sure[i]) * 255;
        // The edge grows a little slower than it shrinks: no flicker, and no trail of the room when you move.
        px[i * 4 + 3] = ready ? Math.min(now, px[i * 4 + 3] * 0.35 + now * 0.65) : now;
      }
      outlineCtx.putImageData(shape, 0, 0);
      ready = true;
    });
    // On a slow computer, show fewer pictures rather than slowing the whole call down.
    const took = performance.now() - started;
    nextLook = started + Math.max(took * 1.5, 1000 / FPS - 10);
  };

  const draw = () => {
    if (!video.videoWidth || video.readyState < 2) return;
    if (performance.now() < nextLook) return;
    fit();
    const { width: w, height: h } = out;
    // One picture for both the outline and the drawing: an older outline would let the room show at the edges.
    frameCtx.drawImage(video, 0, 0, w, h);
    try {
      findPerson();
    } catch {
      ready = false; // everything blurred, never nothing blurred
      nextLook = performance.now() + 200;
    }
    // The background: shrunk, blurred, and stretched back.
    if ('filter' in smallCtx) smallCtx.filter = 'blur(3px)';
    smallCtx.drawImage(frame, 0, 0, small.width, small.height);
    ctx.globalCompositeOperation = 'copy';
    if (ready) {
      ctx.drawImage(outline, 0, 0, w, h);
      ctx.globalCompositeOperation = 'source-in';
      ctx.drawImage(frame, 0, 0, w, h);
      ctx.globalCompositeOperation = 'destination-over';
    }
    ctx.drawImage(small, 0, 0, w, h);
  };

  draw();
  const stream = out.captureStream(FPS);
  const stopTimer = steadyInterval(draw, 1000 / FPS); // keeps going while EA Meet is behind another window
  const track = stream.getVideoTracks()[0];
  return {
    track,
    stop() {
      stopTimer();
      track.stop();
      video.pause();
      video.srcObject = null;
      video.remove();
    },
  };
}
