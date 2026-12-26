// A bucket at a storage company (Wasabi, or any other that speaks Amazon's S3 language), where
// shared files and nightly backups are kept outside this server. Only what EA Meet needs:
// put, get, size, delete and list. Requests are signed as S3 asks (Signature Version 4).
import crypto from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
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
  PermanentRedirect: 'the bucket is in another region',
  AuthorizationHeaderMalformed: 'the bucket is in another region',
  RequestTimeTooSkewed: 'the clock of this server is wrong',
};

/** cfg: { endpoint, region, name, keyId, secret } */
export function createBucket(cfg) {
  const base = new URL(cfg.endpoint);
  const lib = base.protocol === 'http:' ? http : https;

  /** Sends one request and gives back the answer once its first line is in. `body`: { size, sha256, open() }. */
  function send(method, key, { query, body } = {}) {
    const path = `/${enc(cfg.name)}${key ? `/${key.split('/').map(enc).join('/')}` : ''}`;
    const headers = {
      host: base.host,
      'x-amz-content-sha256': body?.sha256 ?? EMPTY,
      'x-amz-date': new Date().toISOString().replace(/[-:]|\.\d+/g, ''),
    };
    const auth = authorization({ method, path, query, headers, region: cfg.region, keyId: cfg.keyId, secret: cfg.secret });
    const q = Object.entries(query ?? {}).map(([k, v]) => `${enc(k)}=${enc(String(v))}`).join('&');
    return new Promise((resolve, reject) => {
      const req = lib.request({
        host: base.hostname, port: base.port || undefined, method, path: path + (q ? `?${q}` : ''),
        headers: { ...headers, Authorization: auth, 'Content-Length': body?.size ?? 0 },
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

/** Puts something small in the bucket, reads it back and removes it. Throws, saying why, when any step fails. */
export async function tryBucket(bucket) {
  const key = `backups/.try-${crypto.randomBytes(6).toString('hex')}`;
  const bytes = crypto.randomBytes(64);
  const { Readable } = await import('node:stream');
  await bucket.put(key, () => Readable.from([bytes]));
  const back = [];
  for await (const part of await bucket.get(key)) back.push(part);
  if (!Buffer.concat(back).equals(bytes)) throw new Error('what came back is not what was stored');
  if (!(await bucket.list('backups/.try-')).some((f) => f.key === key)) throw new Error('the bucket’s list doesn’t show what was stored');
  await bucket.remove(key);
}
