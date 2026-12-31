/**
 * Draws the home page while building and puts it in index.html, in English and in French. A
 * visitor sees it as soon as the page arrives; React takes over when the code has been
 * downloaded. Only the website's address does this: links into the app, and the desktop and
 * phone apps, start as before.
 */
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import french from './i18n/plugin.mjs';

const ROOT = import.meta.dirname;

async function draw(lang, mode) {
  // The drawing asks the server nothing: plans and prices arrive once the page runs.
  const noServer = { name: 'ea-meet-no-server', enforce: 'pre', load: (id) => (id.endsWith('/src/lib/backend.ts') ? `export const backend = { mode: ${JSON.stringify(mode)} };` : null) };
  const server = await createServer({
    configFile: false, root: ROOT, logLevel: 'error', appType: 'custom', plugins: [noServer, french(), react()],
    server: { middlewareMode: true, hmr: false, ws: false, watch: null }, optimizeDeps: { noDiscovery: true, include: [] },
  });
  globalThis.__EA_MEET_DRAW__ = lang;
  try {
    return (await server.ssrLoadModule('/src/drawHome.tsx')).drawHome();
  } finally {
    delete globalThis.__EA_MEET_DRAW__;
    await server.close();
  }
}

/** Runs before anything else on the page. The language is chosen as in src/lib/i18n.ts, "an app" as in src/lib/install.ts. */
const START = `(function(){try{
if(!/^#?\\/?(home)?$/.test(location.hash)||location.search||'__TAURI_INTERNALS__' in window||navigator.standalone||matchMedia('(display-mode: standalone)').matches)return;
var l=null;try{l=localStorage.getItem('eameet.lang')}catch(e){}
if(l!=='en'&&l!=='fr')l=/^fr\\b/i.test(navigator.language||'')?'fr':'en';
document.documentElement.lang=l;
document.getElementById('root').appendChild(document.getElementById('home-'+l).content.cloneNode(true));
}catch(e){}})()`;

export default function prerender() {
  let mode = 'server';
  return {
    name: 'ea-meet-prerender',
    apply: 'build',
    configResolved(config) { mode = config.env.VITE_API_URL ? 'server' : 'demo'; },
    transformIndexHtml: {
      order: 'post',
      async handler(html, { bundle, path }) {
        if (!path.endsWith('/index.html')) return html;
        const pages = [];
        for (const lang of ['en', 'fr']) pages.push(`<template id="home-${lang}">${await draw(lang, mode)}</template>`);
        const font = Object.keys(bundle ?? {}).find((f) => /archivo-latin-wght-normal.*\.woff2$/.test(f));
        if (font) html = html.replace('</title>', `</title>\n    <link rel="preload" href="./${font}" as="font" type="font/woff2" crossorigin />`);
        return html.replace('<div id="root"></div>', () => `<div id="root"></div>\n    ${pages.join('\n    ')}\n    <script>${START}</script>`);
      },
    },
  };
}
