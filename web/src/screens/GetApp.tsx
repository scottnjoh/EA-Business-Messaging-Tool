import { BrandMark } from './BrandMark';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { DESKTOP_RELEASES_REPO, WINDOWS_INSTALLER } from '../lib/config';
import { inDesktopApp, installUpdate, useDesktopUpdate } from '../lib/desktop';
import { runningAsApp, useInstallOffer } from '../lib/install';
import { PhoneSteps } from './PhoneSteps';
import { Icon } from '../ui/Icon';

const RELEASE_CACHE = 'eameet.desktopRelease';

/**
 * Has a desktop release been published on GitHub? GitHub's download links can't be
 * checked from a web page, so this asks its public list of releases instead, and
 * remembers the answer for a while (GitHub limits how often a network may ask).
 */
async function releasePublished(repo: string): Promise<boolean> {
  try {
    const saved = JSON.parse(localStorage.getItem(RELEASE_CACHE) ?? 'null') as { repo: string; ok: boolean; at: number } | null;
    if (saved && saved.repo === repo && Date.now() - saved.at < (saved.ok ? 6 * 3600_000 : 30 * 60_000)) return saved.ok;
  } catch {
    /* ask again */
  }
  let ok: boolean;
  try {
    const r = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' } });
    if (!r.ok && r.status !== 404) return true; // GitHub is only busy (it counts requests per network): the link itself still works
    const release = r.ok ? ((await r.json()) as { assets?: { name: string }[] }) : null;
    ok = !!release?.assets?.some((a) => a.name === WINDOWS_INSTALLER);
  } catch {
    return true; // couldn't ask: never hide the download for that
  }
  localStorage.setItem(RELEASE_CACHE, JSON.stringify({ repo, ok, at: Date.now() }));
  return ok;
}

/** Is the installer actually there? (It isn't until the desktop app has been built and released.) */
export function useAvailable(url: string): boolean | null {
  const [ok, setOk] = useState<boolean | null>(null);
  useEffect(() => {
    if (!url) return;
    let live = true;
    const fromReleases = !!DESKTOP_RELEASES_REPO && url.startsWith(`https://github.com/${DESKTOP_RELEASES_REPO}/releases/`);
    const check = fromReleases
      ? releasePublished(DESKTOP_RELEASES_REPO)
      : fetch(url, { method: 'HEAD' }).then((r) => r.ok && !(r.headers.get('content-type') ?? '').includes('text/html'));
    check.then((v) => live && setOk(v)).catch(() => live && setOk(false));
    return () => {
      live = false;
    };
  }, [url]);
  return url ? ok : false;
}

/** The last step of registering a company: the download for this computer, once there is one. */
export function DownloadStep() {
  const { desktopUrl, platform } = useInstallOffer();
  const available = useAvailable(desktopUrl);
  if (runningAsApp()) return null;
  if (!desktopUrl || available === false) return <Link to="/download" className="btn btn-ghost btn-block"><Icon name="download" size={16} />Get the app for your phone or computer</Link>;
  const os = platform === 'mac' ? 'Mac' : 'Windows';
  return (
    <div className="dj">
      <a className="btn btn-ghost btn-block" href={desktopUrl} download><Icon name="download" size={16} />Download EA Meet for {os}</a>
      <p className="hint" style={{ marginTop: 8 }}>Sign in to it with the same email and password. Your colleagues find this download in EA Meet after they sign in.</p>
    </div>
  );
}

/** The sidebar card: "Get EA Meet for Windows" in a browser, "an update is ready" in the desktop app. */
export function GetAppCard() {
  return inDesktopApp() ? <UpdateCard /> : <InstallCard />;
}

/** Desktop app only: shown when a newer version has been released. Never interrupts: the person chooses when. */
function UpdateCard() {
  const update = useDesktopUpdate();
  const installing = update.status === 'installing';
  if (!update.version || update.status === 'current' || update.status === 'idle') return null;
  return (
    <aside className="getapp" aria-label="EA Meet update">
      <div className="getapp-t"><Icon name="download" size={16} />EA Meet {update.version} is ready</div>
      <small>{update.status === 'error' ? update.message : 'It installs by itself when you’re not using EA Meet. To do it now takes a few seconds, and you stay signed in.'}</small>
      <button type="button" className="getapp-btn" disabled={installing} onClick={() => void installUpdate()}>
        <Icon name="download" size={14} />{installing ? `Updating…${update.percent ? ` ${update.percent}%` : ''}` : 'Update and restart'}
      </button>
    </aside>
  );
}

/** NEW: small "Get the desktop app" card in the sidebar, in the style of the design's live bar. */
function InstallCard() {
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
      {desktop && offer.desktopUrl && available !== false ? (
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
  return (
    <aside className="mgetapp" aria-label="Get the EA Meet app">
      <span className="mgetapp-ic" aria-hidden="true"><BrandMark /></span>
      <div className="mgetapp-b">
        <b>Put EA Meet on your home screen</b>
        <small>Opens like an app, full screen, one tap away.</small>
        {how ? (
          <PhoneSteps platform={offer.platform} />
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
