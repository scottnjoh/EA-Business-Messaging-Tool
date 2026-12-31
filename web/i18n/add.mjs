/** Adds or replaces French texts: node i18n/add.mjs < lines of "English|French" ("server:" first for a message of the server). */
import fs from 'node:fs';
const file = new URL('../src/i18n/fr.json', import.meta.url);
const d = JSON.parse(fs.readFileSync(file, 'utf8'));
for (const line of fs.readFileSync(0, 'utf8').split('\n').filter(Boolean)) {
  const server = line.startsWith('server:');
  const cut = line.lastIndexOf('|', line.startsWith('#') ? line.lastIndexOf('|') - 1 : undefined);
  d[server ? 'server' : 'screens'][line.slice(server ? 7 : 0, cut).replaceAll('\\n', '\n')] = line.slice(cut + 1).replaceAll('\\n', '\n');
}
for (const k of ['screens', 'server']) d[k] = Object.fromEntries(Object.entries(d[k]).sort(([a], [b]) => (a.toLowerCase() < b.toLowerCase() ? -1 : 1)));
fs.writeFileSync(file, `${JSON.stringify(d, null, 1)}\n`);
