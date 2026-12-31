// Keeps the French complete: these fail when a text is added or changed without its French.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { findTexts } from './find.mjs';
import { textFiles } from './list.mjs';
import fr from '../src/i18n/fr.json';

const screens = fr.screens;
const server = fr.server;
const holes = (s) => new Set(s.match(/\{\d\}/g) ?? []);

/** Texts that look like English but aren't shown as words: names, file types, codes, technical details. */
const NOT_WORDS = [
  /^(CPU|VIDEO)$/, // settings of the background blur
  /^features chat calls files security$/, // names of the parts of the home page
  /^use\w+ must be used inside /, /^(Acme Advisory|EA-Meet-Windows-Setup\.exe|Micro|Starter|Team|Business Plus|Enterprise|Lagos|Paris|Accra)$/,
  /^(PDF|XLS|PPT|DOC|IMG|FILE|PNG|ZIP|USD|XAF|FCFA|NPS|GET|POST|PUT|HEAD|Authorization|Content-Type|Accept-Language|Bearer \{0\})$/, /^exe msi /,
  /^(BEGIN|END|VERSION|PRODID|CALSCALE|METHOD|UID|DTSTAMP|DTSTART|DTEND|RRULE|SUMMARY|LOCATION|DESCRIPTION|URL|ACTION|TRIGGER)[:;]/,
  /^600 \{0\}px Archivo/, /^browser, installed \{0\}$/, /^Windows app \{0\}, small window/, /^echo \{0\} \(can/, /^\{0\} · small window setting/, /^(opened|failed: \{0\})$/, // the small picture's letters, and call details
  /^(me|sent|got|mine) \{0\}/, /^(paused|playing)$/, /^ {2}ice errors/, /^\{0\} here \(\{1\}\)$/, /^\[call details\]/, /^\{0\}Z · in the call/, /^ {2}line: \{0\}/, /^can send \{0\} kbps/, /^not known yet$/, /^(\(\{0\}\) EA Meet|\{0\} · EA Meet)$/,
  /^(repeat\(|center\/cover|noopener|<)/, /^NFD$/,
  // What "Report a problem" adds for the technical team (lib/problems.ts): read in English.
  /^(Windows app|online|offline|not available)$/, /^screen \{0\}x\{1\}/, /^\n(This call|Last call on this device):/,
];

const code = textFiles().map((file) => ({ file, texts: findTexts(fs.readFileSync(file, 'utf8'), file) }));
const keyOf = (t) => (t.kind === 'plural' ? `#${t.key}` : t.key);

describe('the French dictionary (docs/LANGUAGES.md)', () => {
  it('has every text of the app', () => {
    const missing = code.flatMap(({ file, texts }) => texts.map(keyOf)
      .filter((k) => !(k in screens) && !(k in server) && !NOT_WORDS.some((re) => re.test(k)))
      .map((k) => `${path.basename(file)}: ${k}`));
    expect(missing, 'add these with: node i18n/add.mjs').toEqual([]);
  });

  it('has nothing the app no longer says', () => {
    const used = new Set(code.flatMap(({ texts }) => texts.map(keyOf)));
    expect(Object.keys(screens).filter((k) => !used.has(k))).toEqual([]);
  });

  it('keeps every value in its place, and both forms of a plural', () => {
    for (const [en, text] of [...Object.entries(screens), ...Object.entries(server)]) {
      expect(text.trim(), en).not.toBe('');
      expect([...holes(text)].filter((h) => !holes(en).has(h)), en).toEqual([]);
      if (en.startsWith('#')) expect(text.split('|'), en).toHaveLength(2);
    }
    const dropped = Object.entries(screens).filter(([en, text]) => holes(text).size < holes(en).size).map(([en]) => en);
    expect(dropped).toEqual(['Join {0} · {1}', '{0} {1} recovery code{2} left.{3}'].filter((k) => k in screens)); // French says "l’appel" for each kind, and has no plural "s" to add
  });
});

describe('messages from the server', () => {
  const root = path.resolve(import.meta.dirname, '../../server');
  /** What the owner's console and setting up the server say: never shown in the app. */
  const INTERNAL = /^(console|administrators|clients|config|webpush|pg)\.mjs$|^(0000_base|0016_client_console|0017_server_sizes|0025_trial_15_days)\.sql$/;

  it('are all known in French', async () => {
    const said = [];
    // The newest version of each database function is the one that runs, but older wordings do no harm.
    const dir = path.join(root, 'db/migrations');
    for (const f of fs.readdirSync(dir).filter((x) => !INTERNAL.test(x))) {
      for (const m of fs.readFileSync(path.join(dir, f), 'utf8').matchAll(/raise exception\s+'((?:[^']|'')+)'/g)) {
        let i = 0;
        if (m[1] !== '%') said.push(m[1].replace(/''/g, "'").replace(/%/g, () => `{${i++}}`));
      }
    }
    for (const f of fs.readdirSync(path.join(root, 'src')).filter((x) => x.endsWith('.mjs') && !INTERNAL.test(x))) {
      for (const m of fs.readFileSync(path.join(root, 'src', f), 'utf8').matchAll(/new HttpError\(\d+, '([^']+)'/g)) said.push(m[1]);
    }
    expect(said.length).toBeGreaterThan(100);
    const unknown = [...new Set(said)].filter((s) => !(s in server) && !(s in screens) && s !== 'No owner account to post as'); // the script that posts updates
    expect(unknown).toEqual([]);
  });
});
