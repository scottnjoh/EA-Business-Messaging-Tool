// Shared files and pictures.
//
// They arrive on the server's own disk. With Wasabi set up (bucket.mjs, docs/FILES.md), each
// shared file is copied to its company's own bucket there within a minute of being sent, sorted by
// kind, month and day (places.mjs). The disk then only keeps the files used most recently, and one that is no longer here is fetched back when somebody opens it.
//
//   <data folder>/files/<conversation id>/<file id>    shared files (private)
//   <data folder>/public/avatars/<user id>/...         profile pictures (public)
//   <data folder>/public/avatars/workspaces/<id>/...   workspace logos (public)
//
// Shared files are only reachable through short-lived signed links, which the server gives
// to people who may see the file's row. Only images and PDFs are served with their real
// type; everything else downloads, so nothing uploaded can open as a web page.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { Readable, Transform } from 'node:stream';
import { HttpError, isUuid, readBody } from './http.mjs';
import { PROFILE, bucketNameFor, keyFor, kindOf, profileText } from './places.mjs';

const MAX_FILE = 25 * 1024 * 1024;
const MAX_IMAGE = 2 * 1024 * 1024;
const LINK_SECONDS = 300;
/** A deleted file stays in the bucket this long, because the backups of the last 14 nights still list it. */
const BUCKET_DAYS = 15;
const INLINE = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf']);
const IMAGE_EXT = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };
const SAFE_PART = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

/** What kind of image these bytes really are (the name and type sent with them are not trusted). */
function sniffImage(b) {
  if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  return null;
}

/** The company that a file belongs to: decides the bucket. It never changes: a workspace stays with its company. */
const COMPANY = `coalesce((select w.company_id from public.conversations c join public.workspaces w on w.id = c.workspace_id
  where c.id = f.conversation_id), app.house_company()) as company`;
/** With where it is at Wasabi: `placed` without a key means under its first name. */
const FILE = `f.id, f.name, f.mime, f.created_at, f.storage_key, f.stored_size, f.bucket_at, p.file_id is not null as placed, p.bucket, p.key, ${COMPANY}`;
const FROM = 'public.files f left join app.file_places p on p.file_id = f.id';

export function createFiles(db, cfg, { storage = null, log = () => {} } = {}) {
  const filesDir = path.join(cfg.dataDir, 'files');
  const publicDir = path.join(cfg.dataDir, 'public');
  const tmpDir = path.join(cfg.dataDir, 'tmp');
  for (const d of [filesDir, path.join(publicDir, 'avatars'), tmpDir]) fs.mkdirSync(d, { recursive: true });

  const sign = (id, exp, inline) => crypto.createHmac('sha256', cfg.fileSecret).update(`${id}.${exp}.${inline ? 1 : 0}`).digest('base64url');
  /** Where a file's bytes live. The key is "<conversation>/<file id>"; anything else is refused. */
  const diskPath = (key) => {
    const parts = String(key).split('/');
    if (parts.length !== 2 || !parts.every((p) => SAFE_PART.test(p))) throw new HttpError(400, 'Bad file');
    return path.join(filesDir, parts[0], parts[1]);
  };

  /** The name of a client's bucket, chosen when it shares its first file. */
  async function bucketOf(company) {
    const known = await db.one('select name from app.client_buckets where company_id = $1', [company]);
    if (known) return known.name;
    const c = await db.one('select id::text, name from public.companies where id = $1', [company]);
    await db.q('insert into app.client_buckets (company_id, name) values ($1, $2) on conflict (company_id) do nothing', [company, bucketNameFor(storage.start, c)]);
    return (await db.one('select name from app.client_buckets where company_id = $1', [company])).name;
  }
  /** Until version 0.3.39 the bucket and the files in it had numbers for names. */
  const firstPlace = (f) => ({ bucket: `${storage.start}-${f.company.replaceAll('-', '').slice(0, 12)}`, key: `files/${f.storage_key}` });
  /** Where to look for a file, best guess first. */
  async function placesOf(f) {
    if (f.key) return [{ bucket: f.bucket, key: f.key }];
    const now = { bucket: await bucketOf(f.company), key: keyFor(f) };
    return f.placed ? [firstPlace(f), now] : [now];
  }
  const sizeAt = (p) => storage.of(p.bucket).size(p.key).catch((e) => { if (e.code === 'NoSuchBucket') return null; throw e; });
  /** Where a file is right now, whole. Null when it isn't at Wasabi. */
  async function findPlace(f) {
    for (const p of await placesOf(f)) if ((await sizeAt(p)) === Number(f.stored_size)) return p;
    return null;
  }

  /** The page about the client at the top of its bucket. Written only when something in it changed. */
  async function writeProfile(company) {
    const b = await db.one('select name, profile from app.client_buckets where company_id = $1', [company]);
    if (!b) return;
    const c = await db.one('select id::text, name, country, house, created_at, suspended_at, paid_until, trial_ends_at from public.companies where id = $1', [company]);
    const kinds = new Map();
    const { rows } = await db.q('select f.name, f.mime, f.created_at, f.stored_size from public.files f join app.file_places p on p.file_id = f.id where p.bucket = $1 and f.deleted_at is null', [b.name]);
    for (const f of rows) {
      const kind = kindOf(f);
      const k = kinds.get(kind) ?? { kind, files: 0, bytes: 0, first: f.created_at, last: f.created_at };
      kinds.set(kind, { kind, files: k.files + 1, bytes: k.bytes + Number(f.stored_size), first: f.created_at < k.first ? f.created_at : k.first, last: f.created_at > k.last ? f.created_at : k.last });
    }
    const text = Buffer.from(profileText(c, b.name, [...kinds.values()].sort((x, y) => (x.kind < y.kind ? -1 : 1))));
    const print = crypto.createHash('sha256').update(text).digest('hex');
    if (print === b.profile) return;
    await (await storage.ready(b.name)).put(PROFILE, () => Readable.from([text]));
    await db.q('update app.client_buckets set profile = $2 where company_id = $1', [company, print]);
  }
  const profileOrLog = (company) => writeProfile(company).catch((e) => log(`files: a client's profile was not written at Wasabi: ${e.message}`));

  /** Files being fetched from the bucket right now: ten people opening one file fetch it once. */
  const fetching = new Map();
  function fetchBack(f) {
    const { id, storage_key: key } = f;
    const size = Number(f.stored_size);
    if (!fetching.has(key)) {
      fetching.set(key, (async () => {
        const tmp = path.join(tmpDir, `${id}.${crypto.randomBytes(6).toString('hex')}`);
        try {
          const at = f.key ? { bucket: f.bucket, key: f.key } : await findPlace(f);
          if (!at) throw new Error('it is not there, or not whole');
          await pipeline(await storage.of(at.bucket).get(at.key), fs.createWriteStream(tmp, { mode: 0o640 }));
          if (fs.statSync(tmp).size !== size) throw new Error('it arrived incomplete');
          fs.mkdirSync(path.dirname(diskPath(key)), { recursive: true });
          fs.renameSync(tmp, diskPath(key));
          newHere += size;
        } finally {
          fs.rmSync(tmp, { force: true });
        }
      })().finally(() => fetching.delete(key)));
    }
    return fetching.get(key);
  }
  let newHere = 0; // bytes that came to this disk since room was last made
  let moving = null;

  /** Copies every sent file that isn't in the bucket yet. Returns how many were copied, and how many couldn't be. */
  async function move() {
    const done = { copied: 0, failed: 0 };
    const changed = new Set();
    const trouble = new Map(); // failures per company: one company's bucket must not hold up the others
    let after = '00000000-0000-0000-0000-000000000000';
    for (;;) {
      const { rows } = await db.q(`select ${FILE} from ${FROM}
        where f.bucket_at is null and f.stored_size is not null and f.deleted_at is null and f.message_id is not null and f.id > $1 order by f.id limit 50`, [after]);
      if (!rows.length) break;
      for (const f of rows) {
        after = f.id;
        if (trouble.get(f.company) >= 3) {
          done.failed++;
          continue;
        }
        try {
          const name = await bucketOf(f.company);
          const bucket = await storage.ready(name);
          const key = keyFor(f);
          const file = diskPath(f.storage_key);
          const want = Number(f.stored_size);
          // After going back to an older backup, it can be in the bucket already.
          const there = async () => (await bucket.size(key)) === want;
          if (fs.existsSync(file) || !(await there())) {
            if (!fs.existsSync(file)) await fetchBack(f); // under its first name
            if ((await bucket.put(key, () => fs.createReadStream(file))) !== want) throw new Error('its size is not what it was when it was shared');
          }
          // Only now that it is safe under its new name.
          if (f.placed && !f.key) {
            if (!(await there())) throw new Error('the new copy is not whole');
            const first = firstPlace(f);
            await storage.of(first.bucket).remove(first.key).catch((e) => { if (e.code !== 'NoSuchBucket') throw e; });
          }
          await db.q('insert into app.file_places (file_id, bucket, key) values ($1, $2, $3) on conflict (file_id) do update set bucket = excluded.bucket, key = excluded.key', [f.id, name, key]);
          await db.q('update public.files set bucket_at = now() where id = $1', [f.id]);
          changed.add(f.company);
          newHere += want;
          done.copied++;
        } catch (e) {
          const n = (trouble.get(f.company) ?? 0) + 1;
          trouble.set(f.company, n);
          if (n === 1) log(`files: ${f.id} was not copied to Wasabi: ${e.message}`);
          done.failed++;
          if (trouble.size >= 3 && !done.copied) return done; // Wasabi itself is the problem: try again in a minute
        }
      }
    }
    for (const company of changed) await profileOrLog(company);
    return done;
  }

  /** Keeps the disk from filling up: removes the files used longest ago, each only after the bucket has confirmed it holds it. */
  async function makeRoom(most = cfg.bucket.keepHere) {
    const here = [];
    for (const conv of fs.readdirSync(filesDir)) {
      const dir = path.join(filesDir, conv);
      if (!SAFE_PART.test(conv) || !fs.statSync(dir).isDirectory()) continue;
      for (const id of fs.readdirSync(dir)) {
        const st = fs.statSync(path.join(dir, id));
        here.push({ id, key: `${conv}/${id}`, size: st.size, used: Math.max(st.atimeMs, st.mtimeMs) });
      }
    }
    newHere = 0;
    let total = here.reduce((n, f) => n + f.size, 0);
    let removed = 0;
    for (const f of here.sort((a, b) => a.used - b.used)) {
      if (total <= most) break;
      const row = isUuid(f.id) ? await db.one(`select ${FILE} from ${FROM} where f.id = $1 and f.storage_key = $2 and f.bucket_at is not null`, [f.id, f.key]) : null;
      if (!row) continue;
      if (Number(row.stored_size) !== f.size || !(await findPlace(row))) {
        log(`files: ${f.id} is missing from the bucket, so it is copied again`);
        await db.q('update public.files set bucket_at = null where id = $1', [f.id]);
        continue;
      }
      fs.rmSync(diskPath(f.key), { force: true });
      total -= f.size;
      removed++;
    }
    return removed;
  }

  async function saveImage(req, relDir) {
    const bytes = await readBody(req, MAX_IMAGE);
    const ext = sniffImage(bytes);
    if (!ext) throw new HttpError(400, 'Use a PNG, JPG or WebP image.');
    const name = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${ext}`;
    const dir = path.join(publicDir, 'avatars', relDir);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, name), bytes);
    return `${cfg.publicUrl}/api/media/avatars/${relDir}/${name}`;
  }

  return {
    /** PUT /api/files/<id>/content: the bytes of your own pending upload. */
    async upload(req, user, fileId) {
      if (!isUuid(fileId)) throw new HttpError(400, 'Bad file');
      const { rows } = await db.asUser(user.id, (c) =>
        c.query('select storage_key, size from public.files where id = $1 and public.can_upload_file(storage_key)', [fileId]));
      const f = rows[0];
      if (!f) throw new HttpError(404, 'Upload not found');
      const size = Number(f.size);
      const dest = diskPath(f.storage_key);
      // Say no before reading anything when the size is already known to be wrong.
      const declared = req.headers['content-length'] === undefined ? size : Number(req.headers['content-length']);
      if (declared > size) throw new HttpError(413, 'That file is larger than it said it was.');
      if (declared < size) throw new HttpError(400, 'The upload didn’t finish. Please try again.');
      const tmp = path.join(tmpDir, `${fileId}.${crypto.randomBytes(6).toString('hex')}`);
      let got = 0;
      const count = new Transform({
        transform(chunk, _enc, cb) {
          got += chunk.length;
          cb(got > size || got > MAX_FILE ? new HttpError(413, 'That file is larger than it said it was.') : null, chunk);
        },
      });
      try {
        await pipeline(req, count, fs.createWriteStream(tmp, { mode: 0o640 }));
        if (got !== size) throw new HttpError(400, 'The upload didn’t finish. Please try again.');
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.renameSync(tmp, dest);
      } catch (e) {
        fs.rmSync(tmp, { force: true });
        throw e instanceof HttpError ? e : new HttpError(400, 'The upload didn’t finish. Please try again.');
      }
      await db.q('update public.files set stored_size = $2 where id = $1', [fileId, got]);
    },

    /** POST /api/files/<id>/url: a 5-minute link, only for people who can see the file. */
    async link(user, fileId, inline) {
      if (!isUuid(fileId)) throw new HttpError(400, 'Bad file');
      const { rows } = await db.asUser(user.id, (c) => c.query('select id, mime from public.files where id = $1', [fileId]));
      if (!rows[0]) throw new HttpError(404, 'That file isn’t available.');
      const open = !!inline && INLINE.has(rows[0].mime);
      const exp = Math.floor(Date.now() / 1000) + LINK_SECONDS;
      return `${cfg.publicUrl}/api/files/${fileId}/content?e=${exp}&i=${open ? 1 : 0}&s=${sign(fileId, exp, open)}`;
    },

    /** GET /api/files/<id>/content?e=&i=&s=: the bytes, if the link is genuine and still valid. */
    async serve(req, res, fileId, query) {
      const exp = Number(query.get('e'));
      const inline = query.get('i') === '1';
      const given = Buffer.from(String(query.get('s') ?? ''));
      const want = Buffer.from(isUuid(fileId) && Number.isFinite(exp) ? sign(fileId, exp, inline) : '');
      if (!want.length || given.length !== want.length || !crypto.timingSafeEqual(given, want) || exp < Date.now() / 1000) {
        throw new HttpError(403, 'This link has expired.');
      }
      const f = await db.one(`select ${FILE} from ${FROM} where f.id = $1 and f.deleted_at is null and f.stored_size is not null`, [fileId]);
      if (!f) throw new HttpError(404, 'That file isn’t available.');
      const file = diskPath(f.storage_key);
      if (storage && (f.bucket_at || f.placed) && !fs.existsSync(file)) {
        try {
          await fetchBack(f);
        } catch (e) {
          log(`files: ${fileId} could not be fetched from the bucket: ${e.message}`);
          throw new HttpError(503, 'This file can’t be opened right now. Try again in a minute.');
        }
      }
      let stat;
      try {
        stat = fs.statSync(file);
      } catch {
        throw new HttpError(404, 'That file isn’t available.');
      }
      const headers = {
        'Content-Type': inline && INLINE.has(f.mime) ? f.mime : 'application/octet-stream',
        'Content-Disposition': `${inline && INLINE.has(f.mime) ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.name)}`,
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'Cross-Origin-Resource-Policy': 'cross-origin',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges',
        'Cache-Control': 'private, max-age=300',
        'Accept-Ranges': 'bytes',
      };
      // Part of a file (how audio and video players skip ahead).
      const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
      let start = 0;
      let end = stat.size - 1;
      if (range && (range[1] || range[2])) {
        if (range[1]) {
          start = Number(range[1]);
          if (range[2]) end = Math.min(Number(range[2]), end);
        } else start = Math.max(0, stat.size - Number(range[2]));
        if (start > end || start >= stat.size) {
          res.writeHead(416, { ...headers, 'Content-Range': `bytes */${stat.size}` });
          return void res.end();
        }
        res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${stat.size}`, 'Content-Length': end - start + 1 });
      } else res.writeHead(200, { ...headers, 'Content-Length': stat.size });
      if (req.method === 'HEAD') return void res.end();
      await pipeline(fs.createReadStream(file, { start, end }), res).catch(() => {});
    },

    /** POST /api/avatars: your own profile picture. Returns its public address. */
    avatar: (req, user) => saveImage(req, user.id),
    /** POST /api/workspaces/<id>/logo: admins of that workspace only. */
    async logo(req, user, workspaceId) {
      if (!isUuid(workspaceId)) throw new HttpError(400, 'Bad workspace');
      const { rows } = await db.asUser(user.id, (c) => c.query('select public.is_ws_admin($1) as ok', [workspaceId]));
      if (!rows[0]?.ok) throw new HttpError(403, 'Only workspace admins can change the logo.');
      return saveImage(req, `workspaces/${workspaceId}`);
    },
    /** GET /api/media/avatars/...: public pictures. */
    async media(req, res, rel) {
      const parts = rel.split('/').map((p) => decodeURIComponent(p));
      const type = IMAGE_EXT[(parts.at(-1) ?? '').split('.').pop()];
      if (!type || parts.length < 2 || parts.length > 3 || !parts.every((p) => SAFE_PART.test(p))) throw new HttpError(404, 'Not found');
      const file = path.join(publicDir, 'avatars', ...parts);
      let stat;
      try {
        stat = fs.statSync(file);
      } catch {
        throw new HttpError(404, 'Not found');
      }
      res.writeHead(200, {
        'Content-Type': type,
        'Content-Length': stat.size,
        'X-Content-Type-Options': 'nosniff',
        'Cross-Origin-Resource-Policy': 'cross-origin',
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'public, max-age=31536000, immutable',
      });
      if (req.method === 'HEAD') return void res.end();
      await pipeline(fs.createReadStream(file), res).catch(() => {});
    },
    /**
     * Clears from disk what nobody can reach any more. Run a few times a day.
     *  - uploads that were never sent in a message within a day are marked deleted;
     *  - a day after a file is deleted (or its message is), its bytes are removed;
     *  - pictures that were replaced more than a day ago are removed.
     * The day's wait means last night's backup still holds anything deleted by mistake.
     * In the bucket a deleted file stays for 15 days, for the same reason.
     */
    async tidy() {
      const done = { files: 0, pictures: 0, leftovers: 0 };
      await db.q(`update public.files set deleted_at = now()
        where message_id is null and deleted_at is null and created_at < now() - interval '1 day'`);
      const gone = await db.q(`select id, storage_key from public.files
        where stored_size is not null and bucket_at is null and deleted_at < now() - interval '1 day' limit 5000`);
      for (const f of gone.rows) {
        try {
          fs.rmSync(diskPath(f.storage_key), { force: true });
        } catch {
          continue; // a key that isn't a path of ours: leave the row for a person to look at
        }
        await db.q('update public.files set stored_size = null where id = $1', [f.id]);
        done.files++;
      }
      if (storage) {
        const copied = await db.q(`select ${FILE}, f.deleted_at < now() - interval '${BUCKET_DAYS} days' as old from ${FROM}
          where f.stored_size is not null and f.bucket_at is not null and f.deleted_at < now() - interval '1 day'`);
        for (const f of copied.rows) {
          try {
            if (fs.existsSync(diskPath(f.storage_key))) {
              fs.rmSync(diskPath(f.storage_key), { force: true });
              done.files++;
            }
            if (!f.old) continue;
            for (const p of await placesOf(f)) await storage.of(p.bucket).remove(p.key).catch((e) => { if (e.code !== 'NoSuchBucket') throw e; });
          } catch (e) {
            log(`files: ${f.id} was not removed from the bucket: ${e.message}`);
            continue; // the next round tries again
          }
          await db.q('update public.files set stored_size = null, bucket_at = null where id = $1', [f.id]);
          await db.q('delete from app.file_places where file_id = $1', [f.id]);
        }
        // Deleted files, a new name, a payment: the profiles follow a few times a day.
        for (const b of (await db.q('select company_id from app.client_buckets')).rows) await profileOrLog(b.company_id);
        await makeRoom().catch((e) => log('files: could not make room:', e.message));
      }
      // Pictures: keep the ones a profile or workspace points at.
      const used = new Set((await db.q(`select avatar_url as u from public.profiles where avatar_url is not null
        union all select logo_url from public.workspaces where logo_url is not null`)).rows
        .map((r) => String(r.u).split('/api/media/avatars/')[1]).filter(Boolean));
      const old = (file) => Date.now() - fs.statSync(file).mtimeMs > 86_400_000;
      const walk = (dir, rel) => {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, e.name);
          const r = rel ? `${rel}/${e.name}` : e.name;
          if (e.isDirectory()) walk(full, r);
          else if (e.isFile() && !used.has(r) && old(full)) {
            fs.rmSync(full, { force: true });
            done.pictures++;
          }
        }
      };
      walk(path.join(publicDir, 'avatars'), '');
      // Uploads that were cut off part-way.
      for (const e of fs.readdirSync(tmpDir)) {
        const full = path.join(tmpDir, e);
        if (old(full)) {
          fs.rmSync(full, { force: true, recursive: true });
          done.leftovers++;
        }
      }
      return done;
    },
    /** Every minute: what was shared since the last time goes to the bucket. One round at a time. */
    toBucket() {
      if (!storage) return Promise.resolve({ copied: 0, failed: 0 });
      moving ??= (async () => {
        const done = await move();
        // Not only a few times a day: a big batch of uploads could fill the disk before that.
        if (newHere > cfg.bucket.keepHere / 10) await makeRoom();
        return done;
      })().finally(() => (moving = null));
      return moving;
    },
    makeRoom,
    diskPath,
    dirs: { filesDir, publicDir, tmpDir },
  };
}
