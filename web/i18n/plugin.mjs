/**
 * While building, turns the English texts of the screens into look-ups (src/lib/i18n.ts), so
 * the app can show them in French. Only texts that have a French version in src/i18n/fr.json
 * are touched; src/test/french.test.ts makes sure they all have one.
 */
import fs from 'node:fs';
import path from 'node:path';
import MagicString from 'magic-string';
import { findTexts } from './find.mjs';
import { hasTexts } from './list.mjs';

const WEB = path.resolve(import.meta.dirname, '..').replaceAll('\\', '/');
const DICTIONARY = `${WEB}/src/i18n/fr.json`;

/** The code with look-ups in place of the texts in `known`, or null when it has none. */
export function translate(code, file, known) {
  const texts = findTexts(code, file).filter((x) => x.kind !== 'plural' && x.kind !== 'mark' && x.key in known);
  if (!texts.length) return null;
  const s = new MagicString(code);
  const put = (from, to, text) => (from === to ? s.appendLeft(from, text) : s.overwrite(from, to, text));
  for (const { kind, key, start, end, holes } of texts) {
    const call = `${kind === 'jsx' ? '__tx' : '__t'}(${JSON.stringify(key)}`;
    const braces = kind === 'jsx' || kind === 'attr';
    const open = `${braces ? '{' : ''}${call}`;
    const close = `)${braces ? '}' : ''}`;
    if (!holes.length) { put(start, end, open + close); continue; }
    // Only the words around the values are replaced; a value can hold texts of its own.
    put(start, holes[0][0], `${open}, [(`);
    holes.forEach(([, to], i) => put(to, i + 1 < holes.length ? holes[i + 1][0] : end, i + 1 < holes.length ? '), (' : `)]${close}`));
  }
  s.prepend(`import { t as __t, tx as __tx } from '${WEB}/src/lib/i18n.ts';`);
  return { code: s.toString(), map: s.generateMap({ source: file, hires: 'boundary', includeContent: true }) };
}

export default function french() {
  let known = {};
  return {
    name: 'ea-meet-french',
    enforce: 'pre',
    buildStart() {
      known = JSON.parse(fs.readFileSync(DICTIONARY, 'utf8')).screens;
      this.addWatchFile?.(DICTIONARY);
    },
    transform(code, id) {
      const file = id.split('?')[0];
      return file.startsWith(`${WEB}/src/`) && hasTexts(file) ? translate(code, file, known) : null;
    },
  };
}
