import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

// The platform console: its own website, separate from the EA Meet app (see docs/CONSOLE.md).
// Builds web/console/index.html into web/dist-console, which the server hands out at its own address.
const here = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  root: `${here}console`,
  base: './',
  envDir: here,
  publicDir: false,
  plugins: [react(), tailwindcss()],
  build: {
    outDir: `${here}dist-console`,
    emptyOutDir: true,
    cssTarget: ['chrome87', 'edge88', 'firefox78', 'safari14'],
  },
  server: { port: 5174 },
});
