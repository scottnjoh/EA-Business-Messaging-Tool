import { useState, type ReactNode } from 'react';
import { appUrl } from '../../lib/appUrl';
import { DESKTOP_DOWNLOADS } from '../../lib/config';
import { runningAsApp, useInstallOffer } from '../../lib/install';
import { Icon } from '../../ui/Icon';
import { Qr } from '../../ui/Qr';
import { PhoneSteps } from '../PhoneSteps';
import { useAvailable } from '../GetApp';
import { SiteLayout, useTitle } from './SiteLayout';

/** NEW: every way to get EA Meet, open to everyone. The device you are on comes first. */
export function Download() {
  useTitle('Get EA Meet');
  const { platform } = useInstallOffer();
  const onPhone = platform === 'ios' || platform === 'android';
  const link = `${appUrl()}#/download`;
  const windows = <Windows key="w" here={platform === 'windows'} link={link} onPhone={onPhone} />;
  const here = onPhone ? <OnPhone key="p" platform={platform} /> : <PhoneFromHere key="p" link={link} />;
  return (
    <SiteLayout>
      <section className="band get">
        <div className="site-in">
          <h1>Get EA Meet</h1>
          <p className="get-s">Free to download. Sign in with the same email and password on every device.</p>
          <div className="get-c">{onPhone ? [here, windows] : [windows, here]}</div>
          {onPhone || platform === 'windows' ? null : <InBrowser />}
        </div>
      </section>
    </SiteLayout>
  );
}

function Card({ icon, title, children }: { icon: 'phone' | 'monitor'; title: string; children: ReactNode }) {
  return <article aria-label={title}><h2><Icon name={icon} size={22} />{title}</h2>{children}</article>;
}

/** On the phone itself: one tap where the browser allows it, else the two steps. */
function OnPhone({ platform }: { platform: 'ios' | 'android' }) {
  const offer = useInstallOffer();
  return (
    <Card icon="phone" title={platform === 'ios' ? 'EA Meet on this iPhone or iPad' : 'EA Meet on this phone'}>
      {runningAsApp() ? <p>You are using it now.</p> : offer.canPrompt ? (
        <>
          <p>It gets its own icon and opens full screen, like any other app.</p>
          <button type="button" className="btn btn-primary btn-block" onClick={() => void offer.prompt()}><Icon name="download" size={17} />Install EA Meet</button>
        </>
      ) : (
        <>
          <p>Your browser adds it to your home screen. There is nothing to download from an app store.</p>
          <PhoneSteps platform={platform} />
        </>
      )}
    </Card>
  );
}

function PhoneFromHere({ link }: { link: string }) {
  return (
    <Card icon="phone" title="EA Meet on your phone">
      <p>Point your phone’s camera at this code, then follow the steps on the phone. For iPhone and Android.</p>
      <Qr value={link} label="QR code that opens this page on your phone" />
    </Card>
  );
}

function Windows({ here, link, onPhone }: { here: boolean; link: string; onPhone: boolean }) {
  const offer = useInstallOffer();
  const available = useAvailable(DESKTOP_DOWNLOADS.windows);
  const [copied, setCopied] = useState(false);
  const send = () => {
    if (typeof navigator.share === 'function') void navigator.share({ title: 'EA Meet', url: link }).catch(() => {});
    else void navigator.clipboard?.writeText(link).then(() => setCopied(true), () => {});
  };
  return (
    <Card icon="monitor" title="EA Meet for Windows">
      <p>Calls ring and messages arrive even when the window is closed. For Windows 10 and 11.</p>
      {available === false ? <p className="get-n">The Windows app can’t be downloaded right now. Try again later.</p> : (
        <a className={`btn btn-block ${onPhone ? 'btn-ghost' : 'btn-primary'}`} href={DESKTOP_DOWNLOADS.windows} download><Icon name="download" size={17} />Download for Windows</a>
      )}
      {onPhone ? (
        <>
          <p className="get-n">This file only opens on a Windows computer. Send yourself this page and open it there.</p>
          <button type="button" className="btn btn-ghost btn-block" onClick={send}><Icon name="share" size={17} />{copied ? 'Link copied' : 'Send this page to my computer'}</button>
        </>
      ) : (
        <details>
          <summary>If Windows or your browser shows a warning</summary>
          <p>The app is new and has no paid signature yet, so Windows warns about it. Only continue with the file you downloaded from this page.</p>
          <ol>
            <li>In Edge, open Downloads, point at the file and choose ⋯, Keep, Show more, then Keep anyway.</li>
            <li>Open the file. On the blue Windows message, choose More info, then Run anyway.</li>
          </ol>
        </details>
      )}
      {here && offer.canPrompt ? (
        <div className="get-alt">
          <p>Or let your browser install it. There is no file to download and no warning, but calls only ring while it is open.</p>
          <button type="button" className="btn btn-ghost btn-block" onClick={() => void offer.prompt()}>Install from the browser</button>
        </div>
      ) : null}
    </Card>
  );
}

/** Mac, Linux and the rest: there is no app to download, but nothing is missing in the browser. */
function InBrowser() {
  const offer = useInstallOffer();
  return (
    <p className="get-other">
      <span>On a Mac or another computer, EA Meet works in the browser.</span>
      {offer.canPrompt ? <button type="button" className="btn btn-ghost btn-sm" onClick={() => void offer.prompt()}>Install from the browser</button> : null}
    </p>
  );
}
