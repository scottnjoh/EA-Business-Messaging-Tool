import fs from 'node:fs';

/** Publishes src/whatsNew.json next to the app, so that an open EA Meet can see that a newer one is there (src/lib/whatsNew.ts). */
export default function whatsNew() {
  return {
    name: 'whats-new',
    apply: 'build',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'whats-new.json', source: JSON.stringify(JSON.parse(fs.readFileSync(new URL('./src/whatsNew.json', import.meta.url), 'utf8'))) });
    },
  };
}
