// A stand-in for coturn: answers like it does to someone asking for a relayed address.
import crypto from 'node:crypto';
import dgram from 'node:dgram';
import { readStun } from '../../src/turncheck.mjs';

const attr = (type, v) => Buffer.concat([Buffer.from([type >> 8, type & 255, v.length >> 8, v.length & 255]), v, Buffer.alloc((4 - (v.length % 4)) % 4)]);
const reply = (type, msg, ...attrs) => {
  const body = Buffer.concat(attrs);
  const head = Buffer.from(msg.subarray(0, 20));
  head.writeUInt16BE(type, 0);
  head.writeUInt16BE(body.length, 2);
  return Buffer.concat([head, body]);
};

export async function fakeRelay({ secret, realm = 'meet.test', open = false, port = 0 }) {
  const sock = dgram.createSocket('udp4');
  const nonce = Buffer.from('a1b2c3d4e5');
  sock.on('message', (m, from) => {
    const { attrs } = readStun(m);
    const send = (b) => sock.send(b, from.port, from.address);
    // 192.0.2.1:49160, "xor-ed" as the standard says.
    const given = reply(0x0103, m, attr(0x0016, Buffer.from([0, 1, 0xe1, 0x1a, 0xe1, 0x12, 0xa6, 0x43])));
    if (open) return send(given);
    const deny = () => send(reply(0x0113, m, attr(0x0009, Buffer.concat([Buffer.from([0, 0, 4, 1]), Buffer.from('Unauthorized')])), attr(0x0014, Buffer.from(realm)), attr(0x0015, nonce)));
    const user = attrs.get(0x0006)?.toString();
    if (!user || !attrs.get(0x0015)?.equals(nonce) || Number(user.split(':')[0]) < Date.now() / 1000) return deny();
    const password = crypto.createHmac('sha1', secret).update(user).digest('base64');
    const key = crypto.createHash('md5').update(`${user}:${realm}:${password}`).digest();
    const mine = crypto.createHmac('sha1', key).update(m.subarray(0, m.length - 24)).digest();
    return attrs.get(0x0008)?.equals(mine) ? send(given) : deny();
  });
  await new Promise((r) => sock.bind(port, '127.0.0.1', r));
  return { port: sock.address().port, stop: () => sock.close() };
}
