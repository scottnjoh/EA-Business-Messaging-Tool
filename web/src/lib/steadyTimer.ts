/**
 * setInterval that keeps time in a hidden tab. Browsers slow normal timers in background
 * tabs to once a minute or less; a worker's timers aren't slowed, so it ticks for us.
 * Falls back to a normal interval where workers aren't available (tests, old browsers).
 */
export function steadyInterval(fn: () => void, ms: number): () => void {
  if (typeof Worker === 'undefined' || typeof URL.createObjectURL !== 'function') {
    const t = window.setInterval(fn, ms);
    return () => window.clearInterval(t);
  }
  try {
    const url = URL.createObjectURL(new Blob([`setInterval(() => postMessage(0), ${Math.max(1000, ms)});`], { type: 'text/javascript' }));
    const w = new Worker(url);
    w.onmessage = () => fn();
    return () => {
      w.terminate();
      URL.revokeObjectURL(url);
    };
  } catch {
    const t = window.setInterval(fn, ms);
    return () => window.clearInterval(t);
  }
}
