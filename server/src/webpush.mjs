// Web Push: a short alert to a phone's browser, even when EA Meet is closed there.
// It travels through the browser maker's own free service (Google, Apple, Mozilla, Microsoft),
// scrambled so that only the phone can read it (RFC 8291), and signed by this server (RFC 8292).
import crypto from 'node:crypto';

const b64 = (b) => Buffer.from(b).toString('base64url');
const hkdf = (key, salt, info, len) => Buffer.from(crypto.hkdfSync('sha256', key, salt, info, len));
const P256 = 'prime256v1';

/** This server's signing key, made from FILE_SECRET so there is nothing more to set up or lose. */
export function serverKey(secret) {
  const ec = crypto.createECDH(P256);
  ec.setPrivateKey(hkdf(secret, '', 'ea-meet phone alerts', 32));
  const pub = ec.getPublicKey();
  return {
    publicKey: b64(pub),
    sign: crypto.createPrivateKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', d: b64(ec.getPrivateKey()), x: b64(pub.subarray(1, 33)), y: b64(pub.subarray(33)) } }),
  };
}

/** Scrambles the text for one phone. `fixed` is for the test with the published example. */
export function encrypt(text, sub, fixed = {}) {
  const phone = Buffer.from(sub.p256dh, 'base64url');
  const auth = Buffer.from(sub.auth, 'base64url');
  const ec = crypto.createECDH(P256);
  if (fixed.privateKey) ec.setPrivateKey(fixed.privateKey);
  else ec.generateKeys();
  const mine = ec.getPublicKey();
  const salt = fixed.salt ?? crypto.randomBytes(16);
  const ikm = hkdf(ec.computeSecret(phone), auth, Buffer.concat([Buffer.from('WebPush: info\0'), phone, mine]), 32);
  const c = crypto.createCipheriv('aes-128-gcm', hkdf(ikm, salt, 'Content-Encoding: aes128gcm\0', 16), hkdf(ikm, salt, 'Content-Encoding: nonce\0', 12));
  const size = Buffer.alloc(5);
  size.writeUInt32BE(4096);
  size[4] = mine.length;
  return Buffer.concat([salt, size, mine, c.update(Buffer.concat([Buffer.from(text), Buffer.from([2])])), c.final(), c.getAuthTag()]);
}

/** Only the browser makers' own services: the address comes from the phone, so it is not trusted. */
export function goodEndpoint(endpoint) {
  try {
    const u = new URL(endpoint);
    return u.protocol === 'https:' && !u.port && !u.username && endpoint.length < 1000
      && /^(fcm\.googleapis\.com|([a-z0-9-]+\.)*(push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com))$/.test(u.hostname);
  } catch {
    return false;
  }
}
export const goodKeys = (k) => {
  try {
    const p = Buffer.from(String(k?.p256dh ?? ''), 'base64url');
    crypto.ECDH.convertKey(p, P256); // refuses anything that is not a point on the curve
    return p.length === 65 && Buffer.from(String(k?.auth ?? ''), 'base64url').length === 16;
  } catch {
    return false;
  }
};

/** Sends one alert. Answers 'sent', 'gone' (the phone turned alerts off) or 'failed'. */
export async function sendPush({ sub, message, key, contact, ttl, urgent, fetchImpl }) {
  const now = Math.floor(Date.now() / 1000);
  const claims = `${b64('{"typ":"JWT","alg":"ES256"}')}.${b64(JSON.stringify({ aud: new URL(sub.endpoint).origin, exp: now + 12 * 3600, sub: contact }))}`;
  const signature = crypto.sign('sha256', Buffer.from(claims), { key: key.sign, dsaEncoding: 'ieee-p1363' });
  const res = await fetchImpl(sub.endpoint, {
    method: 'POST',
    headers: { Authorization: `vapid t=${claims}.${b64(signature)}, k=${key.publicKey}`, 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: String(ttl), Urgency: urgent ? 'high' : 'normal' },
    body: encrypt(JSON.stringify(message), sub),
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  });
  await res.arrayBuffer().catch(() => {});
  return res.ok ? 'sent' : res.status === 404 || res.status === 410 ? 'gone' : 'failed';
}
