import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Relative asset paths, so the build works from any folder (Cloudflare Pages, previews).
  base: './',
  plugins: [react(), tailwindcss()],
  // Write CSS older phone browsers understand. Without this, screen-size rules come out as
  // "(width<=760px)", which Chrome before 104 and Safari before 16.4 ignore, so those
  // phones got the computer layout.
  build: { cssTarget: ['chrome87', 'edge88', 'firefox78', 'safari14'] },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    // UI tests sign in and click through screens; give them room on slower machines.
    testTimeout: 15_000,
    css: false,
    // Tests always use the in-browser demo backend, never a real Supabase project from .env.local.
    env: { VITE_SUPABASE_URL: '', VITE_SUPABASE_ANON_KEY: '', VITE_WORKSPACE_NAME: 'Acme Advisory' },
  },
});
