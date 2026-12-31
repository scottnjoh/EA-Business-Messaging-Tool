// Asks a relay (TURN) for a relayed address over UDP, the way a phone or computer does at the
// start of a call. Proves that it is reachable and accepts the passwords this server makes.
import crypto from 'node:crypto';
import dgram from 'node:dgram';

const COOKIE = 0x2112a442;
const ALLOCATE = 0x0003;

function attr(type, value) {
  const v = Buffer.isBuffer(value) ? value : Buffer.from(value);
  const b = Buffer.alloc(4 + Math.ceil(v.length / 4) * 4);
  b.writeUInt16BE(type, 0);
  b.writeUInt16BE(v.length, 2);
  v.copy(b, 4);
  return b;
}

/** A STUN message; with `login`, signed the "long-term credential" way (RFC 5389, 15.4). */
export function stunMessage(type, id, attrs, login) {
  const body = Buffer.concat(attrs);
  const head = Buffer.alloc(20);
  head.writeUInt16BE(type, 0);
  head.writeUInt16BE(body.length + (login ? 24 : 0), 2);
  head.writeUInt32BE(COOKIE, 4);
  id.copy(head, 8);
  const msg = Buffer.concat([head, body]);
  if (!login) return msg;
  const key = crypto.createHash('md5').update(`${login.username}:${login.realm}:${login.password}`).digest();
  return Buffer.concat([msg, attr(0x0008, crypto.createHmac('sha1', key).update(msg).digest())]);
}

export function readStun(msg) {
  const attrs = new Map();
  for (let at = 20; at + 4 <= msg.length;) {
    const len = msg.readUInt16BE(at + 2);
    if (!attrs.has(msg.readUInt16BE(at))) attrs.set(msg.readUInt16BE(at), msg.subarray(at + 4, at + 4 + len));
    at += 4 + Math.ceil(len / 4) * 4;
  }
  return { type: msg.readUInt16BE(0), attrs };
}

/** Resolves with the relayed address, or throws saying what went wrong. */
export async function checkTurn({ host, port, username, credential }, timeoutMs = 4000) {
  const sock = dgram.createSocket('udp4');
  const ask = (msg) => new Promise((resolve, reject) => {
    const send = () => sock.send(msg, port, host, (e) => e && reject(e));
    const again = setInterval(send, 700); // UDP may lose a packet
    const end = setTimeout(() => done(reject, new Error(`No answer from ${host}:${port} (UDP).`)), timeoutMs);
    const onMessage = (m) => m.length >= 20 && m.subarray(8, 20).equals(msg.subarray(8, 20)) && done(resolve, readStun(m));
    const done = (f, v) => {
      clearInterval(again);
      clearTimeout(end);
      sock.off('message', onMessage);
      f(v);
    };
    sock.on('message', onMessage);
    send();
  });
  sock.on('error', () => {});
  try {
    const udp = attr(0x0019, Buffer.from([17, 0, 0, 0]));
    const first = await ask(stunMessage(ALLOCATE, crypto.randomBytes(12), [udp]));
    const realm = first.attrs.get(0x0014);
    const nonce = first.attrs.get(0x0015);
    if (!realm || !nonce) throw new Error('The relay did not ask for a password, so it is not set up safely.');
    const r = await ask(stunMessage(ALLOCATE, crypto.randomBytes(12), [udp, attr(0x0006, username), attr(0x0014, realm), attr(0x0015, nonce)],
      { username, realm: realm.toString(), password: credential }));
    const a = r.attrs.get(0x0016);
    if (r.type !== 0x0103 || !a) {
      const e = r.attrs.get(0x0009);
      throw new Error(`The relay refused (${e ? `${e[2] * 100 + e[3]} ${e.subarray(4).toString()}` : `answer ${r.type}`}).`);
    }
    if (a[1] !== 1) return 'an IPv6 address';
    const ip = a.readUInt32BE(4) ^ COOKIE;
    return `${[24, 16, 8, 0].map((s) => (ip >>> s) & 255).join('.')}:${a.readUInt16BE(2) ^ (COOKIE >>> 16)}`;
  } finally {
    sock.close();
  }
}
