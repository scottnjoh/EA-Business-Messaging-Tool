// The 6-digit codes authenticator apps show (RFC 6238: SHA-1, 30 seconds, 6 digits).
import crypto from 'node:crypto';

const ABC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32(buf) {
  let bits = 0;
  let n = 0;
  let out = '';
  for (const b of buf) {
    n = (n << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += ABC[(n >>> (bits - 5)) & 31];
      bits -= 5;
      n &= (1 << bits) - 1;
    }
  }
  return bits ? out + ABC[(n << (5 - bits)) & 31] : out;
}
export function fromBase32(s) {
  const out = [];
  let bits = 0;
  let n = 0;
  for (const ch of s) {
    n = (n << 5) | ABC.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      out.push((n >>> (bits - 8)) & 255);
      bits -= 8;
      n &= (1 << bits) - 1;
    }
  }
  return Buffer.from(out);
}

export const stepNow = (ms = Date.now()) => Math.floor(ms / 30_000);
export function codeFor(secret, step) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac('sha1', fromBase32(secret)).update(msg).digest();
  return String((h.readUInt32BE(h[19] & 15) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}
/** The step a code belongs to (this half minute, or one either side for clocks that differ), or null. */
export function matchStep(secret, code, now = Date.now()) {
  const at = stepNow(now);
  let found = null;
  for (const s of [at, at - 1, at + 1]) if (crypto.timingSafeEqual(Buffer.from(codeFor(secret, s)), Buffer.from(code)) && found === null) found = s;
  return found;
}
