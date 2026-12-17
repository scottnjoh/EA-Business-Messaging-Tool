// Downloads every file in Supabase Storage (profile photos, shared files) into a folder,
// for the nightly backup. Usage: node scripts/backup-storage.mjs <out-dir>
// Needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the environment (GitHub secrets only).
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

const url = process.env.SUPABASE_URL?.replace(/\/$/, '');
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
const out = process.argv[2] ?? 'storage';
if (!url || !key) {
  console.log('No SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY: skipping files.');
  process.exit(0);
}
const headers = { apikey: key };
if (key.startsWith('eyJ')) headers.Authorization = `Bearer ${key}`;

const api = async (path, init = {}) => {
  const r = await fetch(`${url}/storage/v1/${path}`, { ...init, headers: { ...headers, ...init.headers } });
  if (!r.ok) throw new Error(`${path}: ${r.status} ${(await r.text()).slice(0, 200)}`);
  return r;
};

/** Every file path in a bucket (folders are walked). */
async function list(bucket, prefix = '') {
  const found = [];
  for (let offset = 0; ; offset += 1000) {
    const items = await (await api(`object/list/${bucket}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prefix, limit: 1000, offset, sortBy: { column: 'name', order: 'asc' } }),
    })).json();
    for (const it of items) {
      const path = prefix ? `${prefix}/${it.name}` : it.name;
      if (it.id === null) found.push(...(await list(bucket, path))); // a folder
      else found.push(path);
    }
    if (items.length < 1000) return found;
  }
}

let files = 0, bytes = 0;
const buckets = await (await api('bucket')).json();
for (const b of buckets) {
  const paths = await list(b.id);
  for (const p of paths) {
    if (p.split('/').includes('..')) continue;
    const data = Buffer.from(await (await api(`object/${b.id}/${p.split('/').map(encodeURIComponent).join('/')}`)).arrayBuffer());
    const dest = join(out, b.id, ...p.split('/'));
    await mkdir(dirname(dest), { recursive: true });
    await writeFile(dest, data);
    files++;
    bytes += data.length;
  }
  console.log(`${b.id}: ${paths.length} files`);
}
console.log(`Saved ${files} files (${(bytes / 1e6).toFixed(1)} MB).`);
