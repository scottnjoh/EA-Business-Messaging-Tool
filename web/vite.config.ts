import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import french from './i18n/plugin.mjs';
import prerender from './prerender.mjs';
import csp from './csp.mjs';
import whatsNew from './whatsNew.mjs';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Relative asset paths, so the build works from any folder (Cloudflare Pages, previews).
  base: './',
  plugins: [french(), react(), tailwindcss(), prerender(), csp(), whatsNew()],
  // Write CSS older phone browsers understand. Without this, screen-size rules come out as
  // "(width<=760px)", which Chrome before 104 and Safari before 16.4 ignore, so those
  // phones got the computer layout.
  build: {
    cssTarget: ['chrome87', 'edge88', 'firefox78', 'safari14'],
    // call.html is the Windows app's small call window (src/callWindow.tsx).
    rolldownOptions: { input: { index: 'index.html', call: 'call.html' } },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    // UI tests sign in and click through screens; give them room on slower machines.
    testTimeout: 15_000,
    css: false,
    // Tests always use the in-browser demo backend, never a real server from .env.local.
    env: { VITE_API_URL: '', VITE_WORKSPACE_NAME: 'Acme Advisory' },
  },
});
