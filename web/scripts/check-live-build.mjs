// Stops a build of the public web app that would not be connected to the EA Meet server.
// Without VITE_API_URL the app runs as a demo with made-up people; that must never replace
// the real app on a public address. A failed build leaves the version that is live in place.
// (Your own server does not use this: server/deploy/update.sh builds with VITE_API_URL=/.)
import { readFileSync } from 'node:fs';

const fromFile = /^VITE_API_URL=(.*)$/m.exec(readFileSync(new URL('../.env.production', import.meta.url), 'utf8'))?.[1]?.trim();
const url = (process.env.VITE_API_URL ?? fromFile ?? '').trim();
if (!url) {
  console.error('VITE_API_URL is empty in web/.env.production, so this build would be a demo, not the real app.');
  console.error('Set it to your EA Meet server address (docs/SERVER-SETUP.md), or build a demo on purpose with: cd web && npx vite build');
  process.exit(1);
}
console.log(`Building the web app for the server at ${url}`);
