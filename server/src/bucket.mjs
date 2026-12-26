// Buckets at a storage company (Wasabi, or any other that speaks Amazon's S3 language), where
// shared files and nightly backups are kept outside this server: one for each company, and one
// for the backups. Only what EA Meet needs: make, put, get, size, delete and list. Requests are signed as S3 asks (Signature Version 4).
import crypto from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const hmac = (key, text) => crypto.createHmac('sha256', key).update(text).digest();
const hex = (data) => crypto.createHash('sha256').update(data).digest('hex');
const EMPTY = hex('');
/** As S3 wants addresses written: everything but letters, digits and -._~ as %XX. */
const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** The Authorization header for one request. `headers` must hold host, x-amz-date and x-amz-content-sha256, in small letters. */
export function authorization({ method, path, query = {}, headers, region, keyId, secret }) {
  const names = Object.keys(headers).sort();
  const signed = names.join(';');
  const q = Object.keys(query).sort().map((k) => `${enc(k)}=${enc(String(query[k]))}`).join('&');
  const request = [method, path, q, ...names.map((n) => `${n}:${String(headers[n]).trim()}`), '', signed, headers['x-amz-content-sha256']].join('\n');
  const at = headers['x-amz-date'];
  const scope = `${at.slice(0, 8)}/${region}/s3/aws4_request`;
  const key = hmac(hmac(hmac(hmac(`AWS4${secret}`, at.slice(0, 8)), region), 's3'), 'aws4_request');
  const signature = hmac(key, ['AWS4-HMAC-SHA256', at, scope, hex(request)].join('\n')).toString('hex');
  return `AWS4-HMAC-SHA256 Credential=${keyId}/${scope},SignedHeaders=${signed},Signature=${signature}`;
}

export class BucketError extends Error {
  constructor(status, code, message) {
    super(message);
    Object.assign(this, { status, code });
  }
}
/** What went wrong, in words the server's owner can act on. */
const WHY = {
  InvalidAccessKeyId: 'the access key is not known there',
  SignatureDoesNotMatch: 'the secret key doesn’t belong to the access key',
  AccessDenied: 'the key may not use this bucket',
  NoSuchBucket: 'there is no bucket with this name in this region',
  BucketAlreadyExists: 'somebody else already uses this bucket name, so choose another name',
  TooManyBuckets: 'the account has reached its number of buckets, so ask Wasabi for more',
  PermanentRedirect: 'the bucket is in another region',
  AuthorizationHeaderMalformed: 'the bucket is in another region',
  RequestTimeTooSkewed: 'the clock of this server is wrong',
};

/** cfg: { endpoint, region, name, keyId, secret } */
export function createBucket(cfg) {
  const base = new URL(cfg.endpoint);
  const lib = base.protocol === 'http:' ? http : https;

  /** Sends one request and gives back the answer once its first line is in. `body`: { size, sha256, open() }. */
  function send(method, key, { query, body, unsigned } = {}) {
    const path = `/${enc(cfg.name)}${key ? `/${key.split('/').map(enc).join('/')}` : ''}`;
    const headers = {
      host: base.host,
      'x-amz-content-sha256': body?.sha256 ?? EMPTY,
      'x-amz-date': new Date().toISOString().replace(/[-:]|\.\d+/g, ''),
    };
    const auth = unsigned ? {} : { Authorization: authorization({ method, path, query, headers, region: cfg.region, keyId: cfg.keyId, secret: cfg.secret }) };
    const q = Object.entries(query ?? {}).map(([k, v]) => `${enc(k)}=${enc(String(v))}`).join('&');
    return new Promise((resolve, reject) => {
      const req = lib.request({
        host: base.hostname, port: base.port || undefined, method, path: path + (q ? `?${q}` : ''),
        headers: { ...headers, ...auth, 'Content-Length': body?.size ?? 0 },
      }, resolve);
      req.setTimeout(60_000, () => req.destroy(new Error('no answer within a minute')));
      req.on('error', reject);
      if (body) pipeline(body.open(), req).catch(reject);
      else req.end();
    });
  }
  async function text(res) {
    let s = '';
    res.setEncoding('utf8');
    for await (const part of res) if (s.length < 5_000_000) s += part;
    return s;
  }
  async function good(res) {
    if (res.statusCode >= 200 && res.statusCode < 300) return res;
    const said = await text(res).catch(() => '');
    const code = /<Code>([^<]+)<\/Code>/.exec(said)?.[1] ?? '';
    throw new BucketError(res.statusCode, code, WHY[code] ?? `the storage answered ${res.statusCode}${code ? ` (${code})` : ''}`);
  }

  return {
    name: cfg.name,
    /** Makes the bucket if it isn't there yet, and makes sure that the outside world can't look into it. */
    async make() {
      const look = await send('GET', '', { query: { 'list-type': 2, 'max-keys': 1 } });
      try {
        (await good(look)).resume();
      } catch (e) {
        if (e.code !== 'NoSuchBucket') throw e;
        // Amazon's oldest region is the one that must not be named.
        const xml = Buffer.from(cfg.region === 'us-east-1' ? '' : `<CreateBucketConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><LocationConstraint>${cfg.region}</LocationConstraint></CreateBucketConfiguration>`);
        try {
          (await good(await send('PUT', '', { body: { size: xml.length, sha256: hex(xml), open: () => Readable.from([xml]) } }))).resume();
        } catch (no) {
          if (no.code !== 'BucketAlreadyOwnedByYou') throw no; // made at this very moment by the other of our programs
        }
      }
      const stranger = await send('GET', '', { query: { 'list-type': 2, 'max-keys': 1 }, unsigned: true });
      stranger.resume();
      if (stranger.statusCode < 400) throw new Error(`the bucket ${cfg.name} is public: make it private at Wasabi first`);
    },
    /** Stores a file. `open()` gives its bytes from the start and is called twice: S3 is told their fingerprint first, and refuses anything that arrives differently. */
    async put(key, open) {
      const sum = crypto.createHash('sha256');
      let size = 0;
      for await (const part of open()) {
        sum.update(part);
        size += part.length;
      }
      (await good(await send('PUT', key, { body: { size, sha256: sum.digest('hex'), open } }))).resume();
      return size;
    },
    /** The bytes, as a stream. */
    get: async (key) => good(await send('GET', key)),
    /** How many bytes are stored under this name, or null when nothing is. */
    async size(key) {
      const res = await send('HEAD', key);
      res.resume();
      if (res.statusCode === 404) return null;
      if (res.statusCode !== 200) throw new BucketError(res.statusCode, '', `the storage answered ${res.statusCode}`);
      return Number(res.headers['content-length']);
    },
    async remove(key) {
      (await good(await send('DELETE', key))).resume();
    },
    /** Every name that starts with `prefix`, with its size. */
    async list(prefix) {
      const found = [];
      let more;
      do {
        const xml = await text(await good(await send('GET', '', { query: { 'list-type': 2, prefix, ...(more ? { 'continuation-token': more } : {}) } })));
        for (const [, one] of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
          found.push({ key: unxml(/<Key>([\s\S]*?)<\/Key>/.exec(one)?.[1] ?? ''), size: Number(/<Size>(\d+)<\/Size>/.exec(one)?.[1] ?? 0) });
        }
        more = /<IsTruncated>true<\/IsTruncated>/.test(xml) ? unxml(/<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/.exec(xml)?.[1] ?? '') : '';
      } while (more);
      return found;
    },
  };
}

const unxml = (s) => s.replace(/&(lt|gt|quot|apos|amp|#(\d+));/g, (_, n, d) => (d ? String.fromCodePoint(Number(d)) : { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' }[n]));

/**
 * All the buckets of this EA Meet. Every company's files are in a bucket of its own, made when the
 * company shares its first file, and the backups are in one more. All names start with cfg.name, so
 * that the access key can be limited to them.
 */
export function createStorage(cfg) {
  const at = (name) => createBucket({ ...cfg, name });
  const made = new Map();
  const ready = async (bucket) => {
    if (!made.has(bucket.name)) made.set(bucket.name, bucket.make());
    try {
      await made.get(bucket.name);
    } catch (e) {
      made.delete(bucket.name); // the next file tries again
      throw e;
    }
    return bucket;
  };
  const nameFor = (company) => {
    if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(String(company))) throw new Error('not a company');
    return `${cfg.name}-${company.replaceAll('-', '').slice(0, 12)}`;
  };
  return {
    nameFor,
    /** A company's bucket, to read from or remove from. */
    of: (company) => at(nameFor(company)),
    /** The same, made first if this is the company's first file. */
    readyFor: (company) => ready(at(nameFor(company))),
    backups: at(`${cfg.name}-backups`),
    readyForBackups: () => ready(at(`${cfg.name}-backups`)),
  };
}

/** Puts something small in the bucket, reads it back and removes it. Throws, saying why, when any step fails. */
export async function tryBucket(bucket) {
  const key = `backups/.try-${crypto.randomBytes(6).toString('hex')}`;
  const bytes = crypto.randomBytes(64);
  await bucket.put(key, () => Readable.from([bytes]));
  const back = [];
  for await (const part of await bucket.get(key)) back.push(part);
  if (!Buffer.concat(back).equals(bytes)) throw new Error('what came back is not what was stored');
  if (!(await bucket.list('backups/.try-')).some((f) => f.key === key)) throw new Error('the bucket’s list doesn’t show what was stored');
  await bucket.remove(key);
}
