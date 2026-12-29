/**
 * Records the sound of a call on the device of the person who pressed Record: their own voice
 * and everyone they hear, mixed into one file. Calls go straight between people's devices, so
 * no server hears them and none could record them.
 *
 * The file is small (about 11 MB an hour). A long call is saved in parts, so that each part
 * fits what a shared file may weigh (docs/CALLS.md, "Recording a call").
 */
export interface RecordedPart {
  blob: Blob;
  /** When this part started (ms). */
  since: number;
  seconds: number;
  /** 1 for the first part. */
  part: number;
  /** Nothing comes after this part. */
  last: boolean;
}

export interface CallRecorder {
  /** When the recording started (ms). */
  since: number;
  /** Adds someone's sound, replaces it, or (null) takes it out. */
  hear(id: string, stream: MediaStream | null): void;
  /** Ends the recording; the last part is handed over before this settles. */
  stop(): Promise<void>;
}

/** A new part starts after this long, or this much. */
export const PART_MS = 110 * 60_000;
export const PART_BYTES = 22 * 1024 * 1024;
/** Enough for clear voices. */
const BITS = 24_000;

type AudioCtx = typeof AudioContext;
const audioContext = (): AudioCtx | undefined => window.AudioContext ?? (window as unknown as { webkitAudioContext?: AudioCtx }).webkitAudioContext;

/** The format this browser records in: WebM (Chrome, Edge, Firefox, the Windows app) or MP4 (Safari, iPhone). */
export function recordingType(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  return ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((t) => MediaRecorder.isTypeSupported?.(t)) ?? '';
}
export const canRecord = () => !!recordingType() && !!audioContext();
/** "webm" or "m4a", from the type the recorder really used. */
export const recordingEnding = (type: string) => (/mp4|aac|m4a/.test(type) ? 'm4a' : 'webm');

export function startRecorder(deliver: (p: RecordedPart) => void): CallRecorder {
  const Ctx = audioContext();
  const type = recordingType();
  if (!Ctx || !type) throw new Error('This browser can’t record calls.');
  const ctx = new Ctx();
  void ctx.resume?.().catch(() => {});
  const out = ctx.createMediaStreamDestination();
  const heard = new Map<string, MediaStreamAudioSourceNode>();
  const since = Date.now();
  let part = 0;
  let stopped = false;
  let current: MediaRecorder | null = null;
  let finished: () => void = () => {};
  const whenFinished = new Promise<void>((r) => { finished = r; });

  const begin = () => {
    const n = ++part;
    const started = Date.now();
    const chunks: Blob[] = [];
    let bytes = 0;
    const rec = new MediaRecorder(out.stream, { mimeType: type, audioBitsPerSecond: BITS });
    current = rec;
    rec.ondataavailable = (e) => {
      if (!e.data?.size) return;
      chunks.push(e.data);
      bytes += e.data.size;
      if (!stopped && current === rec && (bytes >= PART_BYTES || Date.now() - started >= PART_MS)) {
        begin(); // the next part starts before this one closes, so nothing said is lost
        rec.stop();
      }
    };
    rec.onstop = () => {
      const last = stopped && current === rec;
      if (chunks.length) deliver({ blob: new Blob(chunks, { type: (rec.mimeType || type).split(';')[0] }), since: started, seconds: Math.max(1, Math.round((Date.now() - started) / 1000)), part: n, last });
      if (last) {
        for (const s of heard.values()) s.disconnect();
        heard.clear();
        void ctx.close?.().catch(() => {});
        finished();
      }
    };
    rec.start(10_000);
  };
  begin();

  return {
    since,
    hear(id, stream) {
      heard.get(id)?.disconnect();
      heard.delete(id);
      if (stopped || !stream?.getAudioTracks().length) return;
      const source = ctx.createMediaStreamSource(stream);
      source.connect(out);
      heard.set(id, source);
    },
    stop() {
      if (!stopped) {
        stopped = true;
        if (current && current.state !== 'inactive') current.stop();
        else finished();
      }
      return whenFinished;
    },
  };
}

const two = (n: number) => String(n).padStart(2, '0');
/** "Call recording 2026-12-29 14-05.webm", and "… part 2" when a long call was saved in parts. */
export function recordingName(p: Pick<RecordedPart, 'since' | 'part' | 'last'>, type: string, label = 'Call recording'): string {
  const d = new Date(p.since);
  const partly = p.part > 1 || !p.last ? ` part ${p.part}` : '';
  return `${label} ${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}-${two(d.getMinutes())}${partly}.${recordingEnding(type)}`;
}
/** "32 min" or "1 h 05 min". */
export function recordingLength(seconds: number): string {
  const min = Math.max(1, Math.round(seconds / 60));
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${two(min % 60)} min`;
}
