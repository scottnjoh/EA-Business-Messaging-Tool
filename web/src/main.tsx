import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter';
import './styles/tailwind.css';
import './styles/ea-meet.css';
import './styles/app.css';
import './styles/site.css';
import { App } from './App';
import { consumeAuthRedirect } from './lib/authRedirect';
import './lib/install'; // starts listening for the browser's install prompt early
import { routeExternalLinks, startDesktop } from './lib/desktop';

// Email links (invite / password reset) land with tokens in the URL fragment;
// turn them into the right in-app route before the router starts.
consumeAuthRedirect();
routeExternalLinks();
// Desktop app only: eameet:// links, Windows alerts, tray and updates. Does nothing in a browser.
startDesktop();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
