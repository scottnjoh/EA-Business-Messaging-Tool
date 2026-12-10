import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter';
import './styles/tailwind.css';
import './styles/parley.css';
import './styles/app.css';
import { App } from './App';
import { consumeAuthRedirect } from './lib/authRedirect';

// Email links (invite / password reset) land with tokens in the URL fragment;
// turn them into the right in-app route before the router starts.
consumeAuthRedirect();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
