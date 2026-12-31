import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { AuthProvider } from './lib/auth';
import { Home } from './screens/site/Home';

/** The home page as text, for index.html (prerender.mjs). Runs while building, never in the browser. */
export function drawHome(): string {
  const html = renderToStaticMarkup(<AuthProvider><MemoryRouter initialEntries={['/home']}><Home /></MemoryRouter></AuthProvider>);
  return html.replace(/ href="\//g, ' href="#/'); // the app's addresses start with #
}
