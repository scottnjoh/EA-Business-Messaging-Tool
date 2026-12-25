import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startServer, stopCluster } from './helpers.mjs';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
let s, ann, ben, cat, ws, dm;
before(async () => {
  s = await startServer();
  ann = await s.person('ann@x.com', 'Ann Admin');
  ben = await s.person('ben@x.com', 'Ben Member');
  cat = await s.person('cat@x.com', 'Cat Outside');
  ws = (await s.rpc(ann.token, 'list_workspaces'))[0].workspaces.id;
  await s.rpc(ann.token, 'add_workspace_member', { ws, member_email: 'ben@x.com' });
  dm = await s.rpc(ann.token, 'open_dm', { ws, other: ben.id });
});
after(async () => { await s.stop(); stopCluster(); });

const local = (url) => url.replace('https://meet.test', '');
const begin = (who, name, mime, bytes) => s.rpc(who.token, 'begin_upload', { conv: dm, file_name: name, file_mime: mime, file_size: bytes.length });
const put = (who, id, bytes) => s.call('PUT', `/api/files/${id}/content`, { token: who.token, raw: bytes, headers: { 'Content-Type': 'application/octet-stream' } });
const linkFor = async (who, id, inline) => s.call('POST', `/api/files/${id}/url`, { token: who.token, json: { inline } });

test('upload, share, preview, download, delete', async () => {
  const pdf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(5000, 7)]);
  const id = await begin(ann, 'Q4 report — final.pdf', 'application/pdf', pdf);
  // Not yours: refused. Wrong size: refused. Not uploaded yet: can't finish.
  assert.equal((await put(ben, id, pdf)).status, 404);
  assert.equal((await put(ann, id, pdf.subarray(0, 100))).status, 400);
  assert.equal((await put(ann, id, Buffer.concat([pdf, Buffer.from('x')]))).status, 413);
  await assert.rejects(s.rpc(ann.token, 'finish_upload', { fid: id }), /didn’t finish|didn't finish/);
  assert.equal((await put(ann, id, pdf)).status, 200);
  await s.rpc(ann.token, 'finish_upload', { fid: id });
  assert.equal((await put(ann, id, pdf)).status, 404, 'a finished file can’t be replaced');
  assert.equal((await linkFor(ben, id, true)).status, 404, 'not shared yet');
  const msg = await s.rpc(ann.token, 'send_message', { conv: dm, body: 'The report', parent: null, file_ids: [id] });
  const files = (await s.rpc(ben.token, 'get_message', { mid: msg })).files;
  assert.deepEqual(files.map((f) => [f.id, f.name, f.mime, f.size]), [[id, 'Q4 report — final.pdf', 'application/pdf', pdf.length]]);
  assert.deepEqual((await s.rpc(ben.token, 'list_files', { ws })).map((f) => f.id), [id]);
  assert.equal(await s.rpc(ben.token, 'storage_used', { ws }), pdf.length);

  // Preview (opens in the app) and download (saves with its name).
  const open = await linkFor(ben, id, true);
  assert.ok(open.body.url.startsWith('https://meet.test/api/files/'));
  const shown = await fetch(s.base + local(open.body.url));
  assert.equal(shown.status, 200);
  assert.equal(shown.headers.get('content-type'), 'application/pdf');
  assert.match(shown.headers.get('content-disposition'), /^inline/);
  assert.equal(shown.headers.get('x-content-type-options'), 'nosniff');
  assert.deepEqual(Buffer.from(await shown.arrayBuffer()), pdf);
  const save = await fetch(s.base + local((await linkFor(ben, id, false)).body.url));
  assert.equal(save.headers.get('content-type'), 'application/octet-stream');
  assert.equal(save.headers.get('content-disposition'), `attachment; filename*=UTF-8''${encodeURIComponent('Q4 report — final.pdf')}`);
  // Part of a file, as audio and video players ask for.
  const part = await fetch(s.base + local(open.body.url), { headers: { Range: 'bytes=0-8' } });
  assert.equal(part.status, 206);
  assert.equal(await part.text(), '%PDF-1.4\n');
  assert.equal(part.headers.get('content-range'), `bytes 0-8/${pdf.length}`);

  // Links can't be made up, changed or used late; outsiders get none.
  const u = new URL(open.body.url);
  assert.equal((await linkFor(cat, id, true)).status, 404);
  assert.equal((await fetch(`${s.base}/api/files/${id}/content`)).status, 403);
  assert.equal((await fetch(`${s.base}${u.pathname}?e=${u.searchParams.get('e')}&i=0&s=${u.searchParams.get('s')}`)).status, 403, 'preview link reused as download');
  assert.equal((await fetch(`${s.base}${u.pathname}?e=${Number(u.searchParams.get('e')) + 9999}&i=1&s=${u.searchParams.get('s')}`)).status, 403);
  const { createHmac } = await import('node:crypto');
  const past = Math.floor(Date.now() / 1000) - 5;
  const lateSig = createHmac('sha256', s.cfg.fileSecret).update(`${id}.${past}.1`).digest('base64url');
  assert.equal((await fetch(`${s.base}${u.pathname}?e=${past}&i=1&s=${lateSig}`)).status, 403, 'expired');

  // Deleting: only the sharer or an admin; then even a link made earlier stops working.
  await assert.rejects(s.rpc(ben.token, 'delete_file', { fid: id }), /Only the person who shared it or an admin/);
  await s.rpc(ann.token, 'delete_file', { fid: id });
  assert.equal((await fetch(s.base + local(open.body.url))).status, 404);
  assert.deepEqual((await s.rpc(ben.token, 'get_message', { mid: msg })).files, []);
});

test('a web page or a program can’t be shared, and nothing is served as a web page', async () => {
  for (const name of ['setup.exe', 'page.html', 'drawing.svg', 'run.sh']) {
    await assert.rejects(begin(ann, name, 'application/octet-stream', Buffer.from('x')), (e) => e.status === 400, name);
  }
  // A harmless-looking name with a web page inside, and a type claiming to be HTML.
  const html = Buffer.from('<script>alert(1)</script>');
  const id = await begin(ann, 'notes.txt', 'text/html', html);
  assert.equal((await put(ann, id, html)).status, 200);
  await s.rpc(ann.token, 'finish_upload', { fid: id });
  await s.rpc(ann.token, 'send_message', { conv: dm, body: '', parent: null, file_ids: [id] });
  const res = await fetch(s.base + local((await linkFor(ben, id, true)).body.url));
  assert.equal(res.headers.get('content-type'), 'application/octet-stream');
  assert.match(res.headers.get('content-disposition'), /^attachment/);
  assert.match(res.headers.get('content-security-policy'), /sandbox/);
});

test('files stay inside the files folder', async () => {
  const stored = fs.readdirSync(path.join(s.dataDir, 'files', dm));
  assert.equal(stored.length, 2);
  // A row with a path outside the folder (can't be made through the app) is refused, not followed.
  const id = await begin(ann, 'ok.txt', 'text/plain', Buffer.from('abc'));
  await s.app.db.q(`update public.files set storage_key = '../../etc/passwd' where id = $1`, [id]);
  assert.equal((await put(ann, id, Buffer.from('abc'))).status, 400);
  assert.equal(fs.readdirSync(path.join(s.dataDir, 'tmp')).length, 0, 'no half-uploads left behind');
});

test('profile pictures and workspace logos', async () => {
  const up = await s.call('POST', '/api/avatars', { token: ben.token, raw: PNG, headers: { 'Content-Type': 'image/png' } });
  assert.equal(up.status, 200);
  assert.match(up.body.url, new RegExp(`^https://meet\\.test/api/media/avatars/${ben.id}/[0-9a-f-]+\\.png$`));
  const got = await fetch(s.base + local(up.body.url));
  assert.deepEqual([got.status, got.headers.get('content-type')], [200, 'image/png']);
  assert.deepEqual(Buffer.from(await got.arrayBuffer()), PNG);
  const prof = await s.rpc(ben.token, 'update_my_profile', { patch: { avatar_url: up.body.url } });
  assert.equal(prof.avatar_url, up.body.url);
  // What the bytes are decides, not what the upload claims to be.
  const fake = await s.call('POST', '/api/avatars', { token: ben.token, raw: Buffer.from('<html><script>1</script>'), headers: { 'Content-Type': 'image/png' } });
  assert.equal(fake.status, 400);
  assert.equal((await s.call('POST', '/api/avatars', { token: ben.token, raw: Buffer.alloc(2 * 1024 * 1024 + 10, 1) })).status, 413);
  assert.equal((await s.call('POST', '/api/avatars', { raw: PNG })).status, 401);

  assert.equal((await s.call('POST', `/api/workspaces/${ws}/logo`, { token: ben.token, raw: PNG })).status, 403);
  const logo = await s.call('POST', `/api/workspaces/${ws}/logo`, { token: ann.token, raw: PNG });
  assert.equal(logo.status, 200);
  assert.ok(logo.body.url.includes(`/api/media/avatars/workspaces/${ws}/`));
  await s.rpc(ann.token, 'update_workspace', { ws, new_name: null, new_logo_url: logo.body.url });
  assert.equal((await s.rpc(ben.token, 'list_workspaces'))[0].workspaces.logo_url, logo.body.url);
  assert.equal((await fetch(s.base + local(logo.body.url))).status, 200);

  for (const bad of ['../../../etc/passwd', `${ben.id}/..%2F..%2Fx.png`, `${ben.id}/nope.png`, '%2e%2e/%2e%2e/x.png', `${ben.id}/a.html`]) {
    assert.equal((await fetch(`${s.base}/api/media/avatars/${bad}`)).status, 404, bad);
  }
});

test('deleted files, unsent uploads and replaced pictures are cleared from disk a day later', async () => {
  const bytes = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(3000, 9)]);
  const share = async () => {
    const id = await begin(ann, 'notes.pdf', 'application/pdf', bytes);
    await put(ann, id, bytes);
    await s.rpc(ann.token, 'finish_upload', { fid: id });
    const msg = await s.rpc(ann.token, 'send_message', { conv: dm, body: '', parent: null, file_ids: [id] });
    return { id, msg: msg.id ?? msg };
  };
  const onDisk = (id) => fs.existsSync(path.join(s.dataDir, 'files', dm, id));
  const kept = await share();
  const deletedNow = await share();
  const deletedLongAgo = await share();
  await s.rpc(ann.token, 'delete_message', { mid: deletedNow.msg });
  await s.rpc(ann.token, 'delete_message', { mid: deletedLongAgo.msg });
  await s.app.db.q(`update public.files set deleted_at = now() - interval '25 hours' where id = $1`, [deletedLongAgo.id]);
  // Uploaded but never sent: one just now, one two days ago.
  const draft = await begin(ann, 'draft.pdf', 'application/pdf', bytes);
  await put(ann, draft, bytes);
  const abandoned = await begin(ann, 'abandoned.pdf', 'application/pdf', bytes);
  await put(ann, abandoned, bytes);
  await s.app.db.q(`update public.files set created_at = now() - interval '2 days' where id = $1`, [abandoned]);
  // Pictures: Ben's current one, and one he replaced two days ago.
  const current = (await s.rpc(ben.token, 'my_profile')).avatar_url.split('/api/media/avatars/')[1];
  const dir = path.join(s.dataDir, 'public', 'avatars', ben.id);
  fs.writeFileSync(path.join(dir, 'old.png'), PNG);
  fs.writeFileSync(path.join(dir, 'new-not-saved-yet.png'), PNG);
  const twoDaysAgo = new Date(Date.now() - 2 * 86_400_000);
  fs.utimesSync(path.join(dir, 'old.png'), twoDaysAgo, twoDaysAgo);
  fs.utimesSync(path.join(s.dataDir, 'public', 'avatars', current), twoDaysAgo, twoDaysAgo);

  assert.deepEqual(await s.app.files.tidy(), { files: 1, pictures: 1, leftovers: 0 });
  assert.deepEqual([kept.id, deletedNow.id, deletedLongAgo.id, draft, abandoned].map(onDisk), [true, true, false, true, true]);
  assert.deepEqual(fs.readdirSync(dir).sort(), [path.basename(current), 'new-not-saved-yet.png'].sort());
  // The abandoned upload is now marked deleted (its bytes go a day later) and can't be sent any more.
  const row = await s.app.db.one('select deleted_at is not null as deleted from public.files where id = $1', [abandoned]);
  assert.equal(row.deleted, true);
  await assert.rejects(s.rpc(ann.token, 'finish_upload', { fid: abandoned }));
  // Everything still shared keeps working, and a second run finds nothing more to do.
  assert.equal((await fetch(s.base + local((await linkFor(ben, kept.id, false)).body.url))).status, 200);
  assert.deepEqual(await s.app.files.tidy(), { files: 0, pictures: 0, leftovers: 0 });
});
