import { inAppBrowser } from '../lib/install';

/** How to put EA Meet on a phone's home screen, when the browser has no button for it. */
export function PhoneSteps({ platform }: { platform: 'ios' | 'android' }) {
  const ios = platform === 'ios';
  return (
    <ol className="phone-steps">
      {inAppBrowser() ? <li>{ios ? 'This page is open inside another app. Open it in Safari first, from that app’s menu.' : 'This page is open inside another app. Open it in Chrome first, from that app’s menu.'}</li> : null}
      {ios ? (
        <>
          <li>Tap the <b>Share</b> button, a square with an arrow. If you don’t see it, tap <b>⋯</b> first.</li>
          <li>Choose <b>Add to Home Screen</b>, then <b>Add</b>.</li>
        </>
      ) : (
        <>
          <li>Tap the browser menu <b>⋮</b>.</li>
          <li>Choose <b>Install app</b> or <b>Add to Home screen</b>.</li>
        </>
      )}
      <li>Open EA Meet from your home screen and sign in.</li>
    </ol>
  );
}
