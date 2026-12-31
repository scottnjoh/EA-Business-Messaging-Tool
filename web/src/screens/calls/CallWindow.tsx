import { useEffect, useRef, useState } from 'react';
import { miniChannel, type MiniAction, type MiniMessage, type MiniView } from '../../lib/miniCall';
import { MiniCall } from './MiniCall';

/** The Windows app's small call window (call.html). It shows what the main window tells it, and passes on the buttons. */
export function CallWindow() {
  const [view, setView] = useState<MiniView | null>(null);
  const [image, setImage] = useState<string | null>(null);
  const channel = useRef<BroadcastChannel | null>(null);
  useEffect(() => {
    const ch = (channel.current = miniChannel());
    let url: string | null = null;
    ch.onmessage = ({ data }: MessageEvent<MiniMessage>) => {
      if (data.t === 'view') setView(data.view);
      if (data.t !== 'frame') return;
      const old = url;
      url = data.image && URL.createObjectURL(data.image);
      setImage(url);
      // The picture before this one is still on screen until the new one is drawn.
      if (old) window.setTimeout(() => URL.revokeObjectURL(old), 1000);
    };
    ch.postMessage({ t: 'hello' } satisfies MiniMessage);
    return () => ch.close();
  }, []);
  if (!view) return null;
  const act = (action: MiniAction) => channel.current?.postMessage({ t: 'do', action } satisfies MiniMessage);
  return <MiniCall view={view} picture={view.picture && image ? <img src={image} alt="" className="mini-pic" draggable={false} data-tauri-drag-region /> : null} act={act} closable />;
}
