import { qrPath } from '../lib/qr';

export function Qr({ value, label }: { value: string; label: string }) {
  let pic: { size: number; d: string } | null = null;
  try {
    pic = qrPath(value);
  } catch {
    /* too long for a code: the screen says it in words too */
  }
  return pic ? <svg className="ts-qr" viewBox={`0 0 ${pic.size} ${pic.size}`} role="img" aria-label={label} shapeRendering="crispEdges"><path d={pic.d} /></svg> : null;
}
