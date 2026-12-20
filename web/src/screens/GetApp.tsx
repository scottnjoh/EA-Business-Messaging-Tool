import { useEffect, useState } from 'react';
import { useInstallOffer } from '../lib/install';
import { Icon } from '../ui/Icon';

/** Is the installer actually there? (It isn't until the desktop app has been built and uploaded.) */
export function useAvailable(url: string): boolean | null {
  const [ok, setOk] = useState<boolean | null>(null);
  useEffect(() => {
    if (!url) return;
    let live = true;
    fetch(url, { method: 'HEAD' })
      .then((r) => live && setOk(r.ok && !(r.headers.get('content-type') ?? '').includes('text/html')))
      .catch(() => live && setOk(false));
    return () => {
      live = false;
    };
  }, [url]);
  return url ? ok : false;
}

/** NEW: small "Get the desktop app" card in the sidebar, in the style of the design's live bar. */
export function GetAppCard() {
  const offer = useInstallOffer();
  const available = useAvailable(offer.desktopUrl);
  if (offer.hidden) return null;
  const os = offer.platform === 'mac' ? 'Mac' : 'Windows';
  const desktop = offer.platform === 'windows' || offer.platform === 'mac';
  if (!desktop && !offer.canPrompt) return null;
  return (
    <aside className="getapp" aria-label="Get the EA Meet app">
      <button type="button" className="getapp-x" onClick={offer.dismiss} aria-label="Hide for 30 days"><Icon name="x" size={14} /></button>
      <div className="getapp-t"><Icon name="monitor" size={16} />{desktop ? `Get EA Meet for ${os}` : 'Install EA Meet'}</div>
      <small>Calls and alerts even when your browser is closed. Sign in with a link we email you.</small>
      {desktop && available ? (
        <a className="getapp-btn" href={offer.desktopUrl} download><Icon name="download" size={14} />Download for {os}</a>
      ) : offer.canPrompt ? (
        <button type="button" className="getapp-btn" onClick={() => void offer.prompt()}><Icon name="download" size={14} />Install</button>
      ) : (
        <span className="getapp-btn off" aria-disabled="true">Desktop app coming soon</span>
      )}
    </aside>
  );
}

/** NEW: "Add EA Meet to your phone" card at the top of the phone's Chats list. */
export function MobileGetApp() {
  const offer = useInstallOffer();
  const [how, setHow] = useState(false);
  if (offer.hidden || (offer.platform !== 'ios' && offer.platform !== 'android')) return null;
  const ios = offer.platform === 'ios';
  return (
    <aside className="mgetapp" aria-label="Get the EA Meet app">
      <span className="mgetapp-ic" aria-hidden="true">P</span>
      <div className="mgetapp-b">
        <b>Put EA Meet on your home screen</b>
        <small>Opens like an app, full screen, one tap away.</small>
        {how ? (
          <ol className="mgetapp-how">
            {ios ? (
              <>
                <li>Tap <b>Share</b> <Icon name="upload" size={13} /> at the bottom of Safari.</li>
                <li>Choose <b>Add to Home Screen</b>.</li>
              </>
            ) : (
              <>
                <li>Tap the browser menu <b>⋮</b>.</li>
                <li>Choose <b>Install app</b> or <b>Add to Home screen</b>.</li>
              </>
            )}
          </ol>
        ) : null}
      </div>
      <div className="mgetapp-a">
        {offer.canPrompt ? (
          <button type="button" className="btn btn-primary btn-sm" onClick={() => void offer.prompt()}>Install</button>
        ) : (
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setHow((h) => !h)} aria-expanded={how}>{how ? 'Got it' : 'How'}</button>
        )}
        <button type="button" className="icon-btn" onClick={offer.dismiss} aria-label="Hide for 30 days"><Icon name="x" size={16} /></button>
      </div>
    </aside>
  );
}
