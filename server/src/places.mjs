// Where files are at Wasabi, under names a person can read there (docs/FILES.md):
//
//   ea-meet-cm-acme-ltd-1f2e3d4c              the client's bucket
//     00-CLIENT-PROFILE.txt                   who the client is, and what is stored
//     PDF/2026-12/2026-12-26/14-05-33_3f2a9c1b7d04.pdf
//     Call recordings/2026-12/2026-12-29/15-40-02_9b1c2d3e4f5a.webm
//
// Names of files and chats are left out on purpose: they are the client's private business.

/** Times in the names are Cameroon's. */
const ZONE = 'Africa/Douala';
const KINDS = {
  PDF: 'pdf',
  Word: 'doc docx docm odt rtf pages',
  Spreadsheets: 'xls xlsx xlsm ods csv tsv numbers',
  Presentations: 'ppt pptx pptm odp key',
  Images: 'png jpg jpeg gif webp heic heif bmp tif tiff',
  Audio: 'mp3 wav ogg opus m4a aac amr flac',
  Video: 'mp4 m4v mov webm avi mkv 3gp',
  Text: 'txt md log json xml yaml yml ini',
  Archives: 'zip rar 7z tar gz',
};
const BY_END = new Map(Object.entries(KINDS).flatMap(([kind, ends]) => ends.split(' ').map((e) => [e, kind])));
const BY_TYPE = [[/^application\/pdf/, 'PDF'], [/^image\//, 'Images'], [/^audio\//, 'Audio'], [/^video\//, 'Video'], [/^text\//, 'Text']];

const ending = (name) => /\.([a-z0-9]{1,8})$/.exec(String(name).toLowerCase())?.[1] ?? '';
/** What "Record" in a call saves (web/src/lib/callRecorder.ts), in English or French. They get a folder of their own. */
const RECORDING = /^(Call recording|Enregistrement d[’']appel) \d{4}-\d\d-\d\d \d\d-\d\d( part \d+)?\.(webm|m4a)$/;
export const kindOf = ({ name, mime }) => (RECORDING.test(String(name)) && /^audio\//.test(mime ?? '') ? 'Call recordings'
  : BY_END.get(ending(name)) ?? BY_TYPE.find(([t]) => t.test(mime ?? ''))?.[1] ?? 'Other');

const clock = new Intl.DateTimeFormat('en-GB', { timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
const parts = (at) => Object.fromEntries(clock.formatToParts(new Date(at)).map((p) => [p.type, p.value]));
const day = (at) => { const p = parts(at); return `${p.year}-${p.month}-${p.day}`; };

/** Always the same for the same file, so a file that is there already is found again after going back to an old backup. */
export function keyFor(f) {
  const p = parts(f.created_at);
  const end = ending(f.name);
  return `${kindOf(f)}/${p.year}-${p.month}/${p.year}-${p.month}-${p.day}/${p.hour}-${p.minute}-${p.second}_${f.id.replaceAll('-', '').slice(0, 12)}${end ? `.${end}` : ''}`;
}

/** "Société Générale & Fils" of company 1f2e3d4c-... : ea-meet-cm-societe-generale-fils-1f2e3d4c (63 characters at most). */
export function bucketNameFor(start, company) {
  const plain = company.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 22).replace(/^-+|-+$/g, '');
  return `${start}-${plain || 'client'}-${company.id.slice(0, 8)}`;
}

export const PROFILE = '00-CLIENT-PROFILE.txt';
/** `kinds`: [{ kind, files, bytes, first, last }] */
export function profileText(c, bucket, kinds) {
  const size = (n) => (n < 1024 ** 2 ? `${Math.max(1, Math.round(n / 1024))} KB` : n < 1024 ** 3 ? `${(n / 1024 ** 2).toFixed(1)} MB` : `${(n / 1024 ** 3).toFixed(2)} GB`);
  const state = c.house ? 'Platform owner' : c.suspended_at ? 'Deactivated' : c.paid_until && new Date(c.paid_until) > new Date() ? `Active, paid until ${day(c.paid_until)}`
    : c.trial_ends_at && new Date(c.trial_ends_at) > new Date() ? `Free trial until ${day(c.trial_ends_at)}` : 'Not paid';
  const total = kinds.reduce((n, k) => n + k.files, 0);
  return [
    'EA MEET - CLIENT PROFILE', '',
    `Client:          ${c.name}`,
    `Client number:   ${c.id.slice(0, 8)}`,
    `Country:         ${c.country || 'not given'}`,
    `Client since:    ${day(c.created_at)}`,
    `Status:          ${state}`,
    `Bucket:          ${bucket}`, '',
    `DOCUMENTS STORED: ${total}`, '',
    `${'Kind'.padEnd(16)}${'Files'.padStart(7)}${'Size'.padStart(12)}   First        Last`,
    ...kinds.map((k) => `${k.kind.padEnd(16)}${String(k.files).padStart(7)}${size(k.bytes).padStart(12)}   ${day(k.first)}   ${day(k.last)}`), '',
    'HOW DOCUMENTS ARE SORTED', '',
    'Kind / month / day / time of sharing (Cameroon time) and a short code.',
    'Example: PDF/2026-12/2026-12-26/14-05-33_3f2a9c1b7d04.pdf', '',
    'The name of a document and who shared it are only in EA Meet, on the Files page.',
    'EA Meet writes this page itself. Do not rename, move or delete anything here: it would no longer open in EA Meet.', '',
  ].join('\r\n');
}
