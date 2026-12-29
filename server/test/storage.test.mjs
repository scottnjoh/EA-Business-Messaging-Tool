// Shared files and backups in buckets outside the server (Wasabi): one for each company, one for the backups.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { authorization, createBucket, tryBucket } from '../src/bucket.mjs';
import { bucketNameFor, keyFor, kindOf, profileText } from '../src/places.mjs';
import { loadConfig } from '../src/config.mjs';
import { startS3 } from './s3.mjs';
import { startServer, stopCluster } from './helpers.mjs';

let s3, s, ann, ben, ws, dm, own;
const places = new Map(); // where each shared file should be
before(async () => {
  s3 = await startS3();
  s = await startServer(s3.env);
  ann = await s.person('ann@x.com', 'Ann Admin');
  ben = await s.person('ben@x.com', 'Ben Member');
  ws = (await s.rpc(ann.token, 'list_workspaces'))[0].workspaces.id;
  await s.rpc(ann.token, 'add_workspace_member', { ws, member_email: 'ben@x.com' });
  dm = await s.rpc(ann.token, 'open_dm', { ws, other: ben.id });
  own = await bucketOf(ws);
});
/** The bucket of the company that a workspace belongs to. */
const bucketOf = async (ws) => bucketNameFor(s3.cfg.name, await s.app.db.one('select c.id::text, c.name from public.workspaces w join public.companies c on c.id = w.company_id where w.id = $1', [ws]));
after(async () => { await s.stop(); await s3.stop(); stopCluster(); });

const share = async (bytes, name = 'report.pdf') => {
  const id = await s.rpc(ann.token, 'begin_upload', { conv: dm, file_name: name, file_mime: 'application/pdf', file_size: bytes.length });
  assert.equal((await s.call('PUT', `/api/files/${id}/content`, { token: ann.token, raw: bytes, headers: { 'Content-Type': 'application/octet-stream' } })).status, 200);
  await s.rpc(ann.token, 'finish_upload', { fid: id });
  await s.rpc(ann.token, 'send_message', { conv: dm, body: '', parent: null, file_ids: [id] });
  places.set(id, `${own}/${keyFor(await s.app.db.one('select id::text, name, mime, created_at from public.files where id = $1', [id]))}`);
  return id;
};
const open = async (id, headers = {}) => {
  const { url } = (await s.call('POST', `/api/files/${id}/url`, { token: ben.token, json: { inline: true } })).body;
  return fetch(s.base + url.replace('https://meet.test', ''), { headers });
};
const disk = (id) => path.join(s.dataDir, 'files', dm, id);
const cloud = (id) => s3.store.get(places.get(id));
const row = (id) => s.app.db.one('select bucket_at is not null as there, stored_size is not null as kept from public.files where id = $1', [id]);

test('requests are signed exactly as in Amazon’s own published example', () => {
  const headers = { host: 'examplebucket.s3.amazonaws.com', range: 'bytes=0-9', 'x-amz-content-sha256': 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', 'x-amz-date': '20130524T000000Z' };
  const a = authorization({ method: 'GET', path: '/test.txt', headers, region: 'us-east-1', keyId: 'AKIAIOSFODNN7EXAMPLE', secret: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY' });
  assert.match(a, /Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41$/);
});

test('the bucket: store, read, list, remove, and a plain reason when something is wrong', async () => {
  const b = createBucket({ ...s3.cfg, name: 'ea-test-one' });
  await assert.rejects(tryBucket(b), /no bucket with this name/);
  await b.make();
  await b.make();
  await tryBucket(b);
  assert.equal(s3.seen.filter((x) => x === 'PUT ea-test-one').length, 1, 'made once');
  assert.equal([...s3.store.keys()].length, 0, 'the try leaves nothing behind');
  for (const k of ['a', 'b & c', 'd(1)!.pdf', 'é', 'z']) await b.put(`t/${k}`, () => Readable.from([Buffer.from(k)]));
  assert.deepEqual((await b.list('t/')).map((f) => f.key).sort(), ['t/a', 't/b & c', 't/d(1)!.pdf', 't/é', 't/z'].sort());
  assert.deepEqual([await b.size('t/a'), await b.size('t/none')], [1, null]);
  for (const f of await b.list('t/')) await b.remove(f.key);
  for (const [wrong, why] of [[{ keyId: 'NO' }, /key is not known/], [{ secret: 'no' }, /secret key doesn’t belong/], [{ name: 'other-one' }, /may not use this bucket/], [{ region: 'us-east-1' }, /another region/]]) {
    await assert.rejects(createBucket({ ...s3.cfg, name: 'ea-test-one', ...wrong }).make(), why);
  }
  s3.taken.add('ea-test-two');
  await assert.rejects(createBucket({ ...s3.cfg, name: 'ea-test-two' }).make(), /somebody else already uses/);
  s3.state.open = true;
  await assert.rejects(b.make(), /is public/);
  s3.state.open = false;
  assert.throws(() => loadConfig({ PUBLIC_URL: 'https://x', DATABASE_URL: 'x', DATA_DIR: '/tmp/x', FILE_SECRET: 'x'.repeat(40), WASABI_NAME: 'ea' }), /not all of WASABI_REGION[\s\S]*3 to 30 small letters/);
});

test('names at Wasabi say which client, what kind, and when', () => {
  const id = '1f2e3d4c-5b6a-4000-8000-000000000001';
  assert.equal(bucketNameFor('ea-meet-cm', { id, name: 'Société Générale & Fils' }), 'ea-meet-cm-societe-generale-fils-1f2e3d4c');
  assert.equal(bucketNameFor('ea-meet-cm', { id, name: '公司' }), 'ea-meet-cm-client-1f2e3d4c');
  assert.ok(bucketNameFor('a'.repeat(30), { id, name: 'x'.repeat(60) }).length <= 63);
  // Half past eleven at night in London is already tomorrow in Douala.
  assert.equal(keyFor({ id, name: 'Contrat final.PDF', mime: '', created_at: '2026-12-31T23:30:05Z' }), 'PDF/2027-01/2027-01-01/00-30-05_1f2e3d4c5b6a.pdf');
  assert.deepEqual([['a.docx'], ['b.xlsx'], ['c.pptx'], ['d.jpg'], ['e', 'image/png'], ['f.m4a'], ['g.mov'], ['h.zip'], ['i.txt'], ['../../j'], ['k.dwg']].map(([name, mime]) => kindOf({ name, mime })),
    ['Word', 'Spreadsheets', 'Presentations', 'Images', 'Images', 'Audio', 'Video', 'Archives', 'Text', 'Other', 'Other']);
  // What "Record" in a call saves gets a folder of its own, in English and in French.
  assert.equal(keyFor({ id, name: 'Call recording 2026-12-29 15-40.webm', mime: 'audio/webm', created_at: '2026-12-29T14:40:02Z' }), `Call recordings/2026-12/2026-12-29/15-40-02_${id.replaceAll('-', '').slice(0, 12)}.webm`);
  assert.deepEqual([['Enregistrement d’appel 2026-12-29 15-40 part 2.m4a', 'audio/mp4'], ['Call recording 2026-12-29 15-40.webm', 'video/webm'], ['Call recording of the board.webm', 'audio/webm'], ['x.webm', 'audio/webm']]
    .map(([name, mime]) => kindOf({ name, mime })), ['Call recordings', 'Video', 'Video', 'Video']);
  assert.match(keyFor({ id, name: '../../j', mime: '', created_at: '2026-12-26T13:05:33Z' }), /^Other\/2026-12\/2026-12-26\/14-05-33_1f2e3d4c5b6a$/);
  const text = profileText({ id, name: 'Acme', country: 'Cameroon', created_at: '2026-12-01T08:00:00Z', trial_ends_at: '2999-01-01T00:00:00Z' }, 'b', [{ kind: 'PDF', files: 3, bytes: 5e6, first: '2026-12-02T08:00:00Z', last: '2026-12-20T08:00:00Z' }]);
  assert.match(text, /Client: +Acme[\s\S]*Free trial until 2999-01-01[\s\S]*DOCUMENTS STORED: 3[\s\S]*PDF +3 +4\.8 MB +2026-12-02 +2026-12-20/);
});

test('a shared file goes to the bucket, makes room on the disk, and still opens for the right people', async () => {
  const bytes = Buffer.concat([Buffer.from('%PDF-1.4\n'), crypto.randomBytes(300_000)]);
  const id = await share(bytes);
  // Not sent yet: stays here until it is.
  const draft = await s.rpc(ann.token, 'begin_upload', { conv: dm, file_name: 'draft.pdf', file_mime: 'application/pdf', file_size: 3 });
  await s.call('PUT', `/api/files/${draft}/content`, { token: ann.token, raw: Buffer.from('abc'), headers: { 'Content-Type': 'application/octet-stream' } });
  assert.deepEqual(await s.app.files.toBucket(), { copied: 1, failed: 0 });
  assert.deepEqual(cloud(id), bytes);
  assert.equal(cloud(draft), undefined);
  assert.deepEqual(await s.app.files.toBucket(), { copied: 0, failed: 0 }, 'only once');
  assert.ok(fs.existsSync(disk(id)), 'also stays here, to open at once');
  assert.equal(await s.app.files.makeRoom(10_000_000), 0, 'there is room');
  assert.equal(await s.app.files.makeRoom(0), 1);
  assert.deepEqual([fs.existsSync(disk(id)), fs.existsSync(disk(draft))], [false, true], 'what is not in the bucket is never removed');

  // Ten people open it at the same time: it is fetched once, and comes back whole.
  s3.seen.length = 0;
  const all = await Promise.all(Array.from({ length: 10 }, () => open(id)));
  for (const r of all) assert.deepEqual([r.status, r.headers.get('content-type'), Buffer.compare(Buffer.from(await r.arrayBuffer()), bytes)], [200, 'application/pdf', 0]);
  assert.deepEqual(s3.seen, [`GET ${places.get(id)}`]);
  const part = await open(id, { Range: 'bytes=0-8' });
  assert.deepEqual([part.status, await part.text(), s3.seen.length], [206, '%PDF-1.4\n', 1], 'the second time from here');
  assert.equal((await s.call('POST', `/api/files/${id}/url`, { token: (await s.person('eve@x.com', 'Eve')).token, json: {} })).status, 404);
});

test('when the bucket doesn’t answer, nothing is lost and people get a clear message', async () => {
  const [a, b] = [await share(Buffer.from('%PDF first')), await share(Buffer.from('%PDF second'))];
  await s.app.files.toBucket();
  await s.app.files.makeRoom(0);
  const c = await share(Buffer.from('%PDF third'));
  s3.state.down = true;
  assert.equal((await s.app.files.toBucket()).failed, 1);
  assert.equal((await row(c)).there, false);
  const r = await open(a);
  assert.equal(r.status, 503);
  assert.match((await r.json()).error, /Try again in a minute/);
  assert.equal((await open(c)).status, 200, 'what is still here opens');
  await assert.rejects(s.app.files.makeRoom(0).then(async () => { await share(Buffer.from('x')); throw new Error('ok'); }), /ok/);
  s3.state.down = false;
  assert.equal(await (await open(a)).text(), '%PDF first');
  // Changed or cut short on the way: not passed on.
  s3.store.set(places.get(b), Buffer.from('%PDF sec'));
  assert.equal((await open(b)).status, 503);
  s3.store.set(places.get(b), Buffer.from('%PDF second'));
  assert.ok(!fs.readdirSync(path.join(s.dataDir, 'tmp')).length, 'nothing half-fetched is left');
  await s.app.files.toBucket();
  // Gone from the bucket while it is still here: kept, and copied again.
  s3.store.delete(places.get(c));
  await s.app.files.makeRoom(0);
  assert.ok(fs.existsSync(disk(c)));
  await s.app.files.toBucket();
  assert.ok(cloud(c));
});

test('after going back to an older backup, files that are already in the bucket are found there', async () => {
  const id = await share(Buffer.from('%PDF old'));
  await s.app.files.toBucket();
  await s.app.files.makeRoom(0);
  await s.app.db.q('update public.files set bucket_at = null where id = $1', [id]);
  assert.equal((await s.app.files.toBucket()).failed, 0);
  assert.equal(await (await open(id)).text(), '%PDF old');
});

test('files copied under their first names move to the new ones, also when the disk no longer has them', async () => {
  const { id: co } = await s.app.db.one('select company_id::text as id from public.workspaces where id = $1', [ws]);
  const old = `ea-test-${co.replaceAll('-', '').slice(0, 12)}`;
  const [here, away] = [await share(Buffer.from('%PDF here')), await share(Buffer.from('%PDF away'))];
  await s.app.files.toBucket();
  s3.buckets.add(old);
  for (const id of [here, away]) { // as version 0.3.39 left them, and after the database change
    s3.store.set(`${old}/files/${dm}/${id}`, cloud(id));
    s3.store.delete(places.get(id));
    await s.app.db.q('update app.file_places set bucket = null, key = null where file_id = $1', [id]);
    await s.app.db.q('update public.files set bucket_at = null where id = $1', [id]);
  }
  fs.rmSync(disk(away));
  assert.equal(await (await open(away)).text(), '%PDF away', 'opens before it is moved');
  fs.rmSync(disk(away));
  // The old copy only goes once the new one is there.
  s3.taken.add(own);
  s3.state.down = true;
  await s.app.files.toBucket();
  s3.state.down = false;
  assert.ok(s3.store.has(`${old}/files/${dm}/${away}`));
  assert.deepEqual(await s.app.files.toBucket(), { copied: 2, failed: 0 });
  assert.deepEqual([here, away].map((id) => cloud(id)?.toString()), ['%PDF here', '%PDF away']);
  assert.equal([...s3.store.keys()].filter((k) => k.startsWith(`${old}/`)).length, 0);
  fs.rmSync(disk(away));
  assert.equal(await (await open(away)).text(), '%PDF away');
});

test('each client’s bucket has a page about the client, kept up to date', async () => {
  const page = () => s3.store.get(`${own}/00-CLIENT-PROFILE.txt`)?.toString() ?? '';
  const count = () => Number(/DOCUMENTS STORED: (\d+)/.exec(page())?.[1]);
  const before = count();
  assert.ok(before > 0);
  const id = await share(Buffer.from('%PDF new'), 'Salaires confidentiels.pdf');
  await s.app.files.toBucket();
  assert.equal(count(), before + 1);
  assert.ok(![...s3.store.keys()].join().includes('Salaires') && !page().includes('Salaires'), 'names of documents stay in EA Meet');
  await s.rpc(ann.token, 'delete_file', { fid: id });
  s3.seen.length = 0;
  await s.app.files.tidy();
  assert.equal(count(), before);
  await s.app.files.tidy();
  assert.equal(s3.seen.filter((x) => x === `PUT ${own}/00-CLIENT-PROFILE.txt`).length, 1, 'only when something changed');
  // A new name for the client: the bucket keeps its own.
  const { id: co, name } = await s.app.db.one('select c.id::text, c.name from public.workspaces w join public.companies c on c.id = w.company_id where w.id = $1', [ws]);
  await s.app.db.q(`update public.companies set name = 'New Name' where id = $1`, [co]);
  const next = await share(Buffer.from('%PDF after'));
  await s.app.files.toBucket();
  assert.ok(cloud(next));
  assert.match(page(), /Client: +New Name/);
  await s.app.db.q('update public.companies set name = $2 where id = $1', [co, name]);
});

test('a deleted file leaves the disk after a day and the bucket after 15 days', async () => {
  const [now, day, fortnight] = [await share(Buffer.from('%PDF 1')), await share(Buffer.from('%PDF 2')), await share(Buffer.from('%PDF 3'))];
  await s.app.files.toBucket();
  for (const id of [now, day, fortnight]) await s.rpc(ann.token, 'delete_file', { fid: id });
  assert.equal((await s.call('POST', `/api/files/${now}/url`, { token: ben.token, json: {} })).status, 404, 'nobody can open it any more, at once');
  await s.app.db.q(`update public.files set deleted_at = now() - interval '2 days' where id = $1`, [day]);
  await s.app.db.q(`update public.files set deleted_at = now() - interval '16 days' where id = $1`, [fortnight]);
  await s.app.files.tidy();
  assert.deepEqual([now, day, fortnight].map((id) => [fs.existsSync(disk(id)), !!cloud(id)]), [[true, true], [false, true], [false, false]]);
  assert.deepEqual(await row(fortnight), { there: false, kept: false });
});

test('every company’s files are in a bucket of its own, and one that fails doesn’t hold up the others', async () => {
  const shareAs = async (email, name) => {
    const p = await s.person(email, name);
    p.ws = await s.rpc(p.token, 'create_company', { company_name: name, country: 'Cameroon', size: '1-10', plan: 'company' });
    const conv = (await s.rpc(p.token, 'list_conversations', { ws: p.ws }))[0].id;
    p.ids = [];
    for (let i = 0; i < 4; i++) {
      const bytes = Buffer.from(`%PDF ${name} ${i}`);
      const id = await s.rpc(p.token, 'begin_upload', { conv, file_name: 'a.pdf', file_mime: 'application/pdf', file_size: bytes.length });
      await s.call('PUT', `/api/files/${id}/content`, { token: p.token, raw: bytes, headers: { 'Content-Type': 'application/octet-stream' } });
      await s.rpc(p.token, 'finish_upload', { fid: id });
      await s.rpc(p.token, 'send_message', { conv, body: '', parent: null, file_ids: [id] });
      p.ids.push(id);
    }
    p.bucket = await bucketOf(p.ws);
    p.stored = () => [...s3.store.keys()].filter((k) => k.startsWith(`${p.bucket}/PDF/`)).map((k) => k.split('_').at(-1)).sort();
    p.codes = p.ids.map((id) => `${id.replaceAll('-', '').slice(0, 12)}.pdf`).sort();
    return p;
  };
  const acme = await shareAs('ann@acme.com', 'Acme');
  const globex = await shareAs('bob@globex.com', 'Globex');
  assert.equal(new Set([own, acme.bucket, globex.bucket]).size, 3);
  s3.taken.add(acme.bucket); // Acme's bucket can't be made
  const first = await s.app.files.toBucket();
  assert.deepEqual([first.copied, first.failed], [4, 4]);
  assert.deepEqual([acme.stored(), globex.stored()], [[], globex.codes]);
  s3.taken.delete(acme.bucket);
  assert.deepEqual(await s.app.files.toBucket(), { copied: 4, failed: 0 });
  assert.deepEqual(acme.stored(), acme.codes);
  assert.match(acme.bucket, /^ea-test-acme-[0-9a-f]{8}$/);
  // Fetched back from the right one, and only for its own people.
  await s.app.files.makeRoom(0);
  s3.seen.length = 0;
  const { url } = (await s.call('POST', `/api/files/${acme.ids[0]}/url`, { token: acme.token, json: { inline: true } })).body;
  assert.equal(await (await fetch(s.base + url.replace('https://meet.test', ''))).text(), '%PDF Acme 0');
  assert.deepEqual(s3.seen.map((x) => x.split('/')[0]), [`GET ${acme.bucket}`]);
  assert.equal((await s.call('POST', `/api/files/${acme.ids[0]}/url`, { token: globex.token, json: {} })).status, 404);
  // Removing one company's file leaves the other's bucket alone.
  await s.rpc(acme.token, 'delete_file', { fid: acme.ids[0] });
  await s.app.db.q(`update public.files set deleted_at = now() - interval '16 days' where id = $1`, [acme.ids[0]]);
  await s.app.files.tidy();
  assert.deepEqual([acme.stored().length, globex.stored().length], [3, 4]);
});

test('paying companies store without a limit, only while the bucket is connected; a trial keeps its limit', async () => {
  assert.equal((await s.call('GET', '/api/site')).body.unlimited_files, true);
  const co = async (id) => (await s.app.db.one('select app.storage_limit(c) as gb from public.companies c where id = $1', [id])).gb;
  const { id } = await s.app.db.one(`insert into public.companies (name, plan_id, trial_ends_at) values ('Trial Ltd', 'company', now() + interval '1 day') returning id`);
  assert.equal(await co(id), 1);
  await s.app.db.q(`update public.companies set paid_until = now() + interval '1 day', seats = 4 where id = $1`, [id]);
  assert.equal(await co(id), null);
  await s.app.db.q('update app.platform_settings set files_elsewhere = false');
  assert.equal(await co(id), 25);
  assert.equal((await s.call('GET', '/api/site')).body.unlimited_files, false);
  await s.app.db.q('update app.platform_settings set files_elsewhere = true');
});

test('nightly backups go to the bucket, can be read back, and old ones are removed', async () => {
  const cli = (args, file) => new Promise((resolve) => {
    const p = spawn(process.execPath, [fileURLToPath(new URL('../cli.mjs', import.meta.url)), ...args], {
      stdio: [file ? fs.openSync(file, 'r') : 'ignore', 'pipe', 'pipe'],
      env: { ...process.env, ...s3.env, DATABASE_URL: s.database.url, PUBLIC_URL: 'https://meet.test', DATA_DIR: s.dataDir, FILE_SECRET: s.cfg.fileSecret, MAIL_MODE: 'file' },
    });
    const out = [];
    let err = '';
    p.stdout.on('data', (d) => out.push(d));
    p.stderr.on('data', (d) => (err += d));
    p.on('close', (code) => resolve({ code, out: Buffer.concat(out), err }));
  });
  const today = new Date().toISOString().slice(0, 10);
  const dump = path.join(s.dataDir, 'x.dump');
  fs.writeFileSync(dump, crypto.randomBytes(200_000));
  s3.store.set('ea-test-backups/backups/db-2026-01-01_021700.dump', Buffer.from('old'));
  s3.store.set('ea-test-backups/backups/pictures-2026-01-01_021700.tar.gz', Buffer.from('old'));
  const r = await cli(['storage-backup', `db-${today}_021700.dump`], dump);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual([...s3.store.keys()].filter((k) => k.startsWith('ea-test-backups/')).sort(), [`ea-test-backups/backups/db-${today}_021700.dump`, 'ea-test-backups/backups/pictures-2026-01-01_021700.tar.gz'].sort());
  assert.match((await cli(['storage-list'])).out.toString(), new RegExp(`db-${today}_021700.dump  0.2 MB`));
  assert.deepEqual((await cli(['storage-get', `db-${today}_021700.dump`])).out, fs.readFileSync(dump));
  assert.equal((await cli(['storage-backup', '../x'], dump)).code, 1);
  assert.equal((await cli(['storage-get', 'db-none.dump'])).code, 1);
  await share(Buffer.from('%PDF sync'));
  assert.match((await cli(['storage-sync'])).out.toString(), /1 file\(s\) copied/);
  assert.equal((await cli(['test-storage'])).code, 0);
  s3.state.down = true;
  assert.equal((await cli(['storage-backup', `db-${today}_031700.dump`], dump)).code, 1, 'a failed copy is not called a backup');
  assert.equal((await cli(['storage-sync'])).code, 0, 'nothing to do');
  s3.state.down = false;
});
