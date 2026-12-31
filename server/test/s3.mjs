// A stand-in for Wasabi: keeps what it is given in memory, and checks every signature and
// fingerprint itself, the way S3 does (written separately from src/bucket.mjs on purpose).
import crypto from 'node:crypto';
import http from 'node:http';

export async function startS3({ name = 'ea-test', region = 'eu-central-1', keyId = 'KEY1', secret = 'secret/One+1' } = {}) {
  /** Files by "bucket/key", and the buckets that exist. */
  const store = new Map();
  const buckets = new Set();
  const taken = new Set(); // names that belong to somebody else
  const seen = [];
  const state = { down: false, open: false };
  const h = (k, s) => crypto.createHmac('sha256', k).update(s).digest();
  const server = http.createServer(async (req, res) => {
    const parts = [];
    for await (const c of req) parts.push(c);
    const body = Buffer.concat(parts);
    const no = (status, code) => {
      const xml = `<?xml version="1.0"?><Error><Code>${code}</Code></Error>`;
      res.writeHead(status, { 'Content-Type': 'application/xml' });
      res.end(req.method === 'HEAD' ? undefined : xml);
    };
    if (state.down) return no(503, 'SlowDown');
    const [path, qs = ''] = req.url.split('?');
    const a = /^AWS4-HMAC-SHA256 Credential=([^/]+)\/(\d{8})\/([^/]+)\/s3\/aws4_request,SignedHeaders=([^,]+),Signature=([0-9a-f]{64})$/.exec(req.headers.authorization ?? '');
    if (!a) return state.open ? res.end('<ListBucketResult/>') : no(403, 'AccessDenied');
    const [, id, day, reg, names, sig] = a;
    if (id !== keyId) return no(403, 'InvalidAccessKeyId');
    if (reg !== region) return no(400, 'AuthorizationHeaderMalformed');
    const said = req.headers['x-amz-content-sha256'];
    const canon = `${req.method}\n${path}\n${qs.split('&').filter(Boolean).sort().join('&')}\n${names.split(';').map((n) => `${n}:${req.headers[n]}\n`).join('')}\n${names}\n${said}`;
    const toSign = `AWS4-HMAC-SHA256\n${req.headers['x-amz-date']}\n${day}/${reg}/s3/aws4_request\n${crypto.createHash('sha256').update(canon).digest('hex')}`;
    if (h(h(h(h(h(`AWS4${secret}`, day), reg), 's3'), 'aws4_request'), toSign).toString('hex') !== sig) return no(403, 'SignatureDoesNotMatch');
    if (crypto.createHash('sha256').update(body).digest('hex') !== said) return no(400, 'XAmzContentSHA256Mismatch');
    const [, b, ...rest] = path.split('/').map(decodeURIComponent);
    if (!b.startsWith(`${name}-`)) return no(403, 'AccessDenied'); // the key's policy
    const key = rest.join('/');
    seen.push(`${req.method} ${b}${key ? `/${key}` : ''}`);
    if (!key && req.method === 'PUT') {
      if (taken.has(b)) return no(409, 'BucketAlreadyExists');
      if (!body.toString().includes(`<LocationConstraint>${region}</LocationConstraint>`)) return no(400, 'IllegalLocationConstraintException');
      return buckets.add(b), res.end();
    }
    if (!buckets.has(b)) return no(404, 'NoSuchBucket');
    const at = `${b}/${key}`;
    if (req.method === 'PUT') return store.set(at, body), res.end();
    if (req.method === 'DELETE') return store.delete(at), res.writeHead(204), res.end();
    if (!key) {
      // Two names at a time, so that asking for the rest is tested too.
      const q = new URLSearchParams(qs);
      const all = [...store.keys()].filter((k) => k.startsWith(at)).map((k) => k.slice(at.length)).filter((k) => k.startsWith(q.get('prefix') ?? '')).sort();
      const from = q.get('continuation-token') ? all.findIndex((k) => k > q.get('continuation-token')) : 0;
      const page = from < 0 ? [] : all.slice(from, from + 2);
      const more = from >= 0 && from + 2 < all.length;
      const x = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
      return res.end(`<ListBucketResult><IsTruncated>${more}</IsTruncated>${more ? `<NextContinuationToken>${x(page.at(-1))}</NextContinuationToken>` : ''}${page.map((k) => `<Contents><Key>${x(k)}</Key><Size>${store.get(at + k).length}</Size></Contents>`).join('')}</ListBucketResult>`);
    }
    const v = store.get(at);
    if (!v) return no(404, 'NoSuchKey');
    res.writeHead(200, { 'Content-Length': v.length });
    res.end(req.method === 'HEAD' ? undefined : v);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const endpoint = `http://127.0.0.1:${server.address().port}`;
  return {
    store, buckets, taken, seen, state, endpoint,
    env: { WASABI_NAME: name, WASABI_REGION: region, WASABI_KEY_ID: keyId, WASABI_SECRET: secret, WASABI_ENDPOINT: endpoint },
    cfg: { endpoint, region, name, keyId, secret },
    stop: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }),
  };
}
