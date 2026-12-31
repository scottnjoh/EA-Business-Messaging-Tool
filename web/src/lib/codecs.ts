/**
 * Which video format a call uses. Left alone, each browser puts its own favourite first (iPhones
 * H.264, Chrome VP8), so the format would depend on who starts the call. H.264 is the risky one:
 * some Android phones can't make it at all, and it has size limits that a shared screen goes over.
 * Every browser that can make calls has VP8, so all of them are asked to use it first. The others
 * stay in the list, for a device that surprises us. Sound is Opus everywhere, by default.
 */
export function vp8First<T extends { mimeType: string }>(codecs: T[]): T[] {
  const vp8 = (c: T) => c.mimeType.toLowerCase() === 'video/vp8';
  return [...codecs.filter(vp8), ...codecs.filter((c) => !vp8(c))];
}

/** Call before each offer and answer: both sides must ask, as each one only decides what it receives. */
export function preferVp8(pc: RTCPeerConnection) {
  try {
    const all = RTCRtpReceiver.getCapabilities('video')?.codecs;
    if (!all?.length) return;
    for (const t of pc.getTransceivers()) if (t.receiver.track.kind === 'video' && t.currentDirection !== 'stopped') t.setCodecPreferences(vp8First(all));
  } catch {
    /* an old browser: it uses its own order, and the call still works */
  }
}

/** The formats this side sends now, for the call details: "opus, VP8". */
export const sending = (pc: RTCPeerConnection): string =>
  pc.getSenders().filter((s) => s.track).map((s) => s.getParameters?.().codecs?.[0]?.mimeType.split('/')[1] ?? '?').join(', ') || 'nothing';
