import test from 'node:test';
import assert from 'node:assert/strict';
import { relayLogin } from '../src/calls.mjs';
import { checkTurn, stunMessage } from '../src/turncheck.mjs';
import { fakeRelay } from './fixtures/relay.mjs';

const attr = (type, v) => Buffer.concat([Buffer.from([0, type, 0, v.length]), v, Buffer.alloc((4 - (v.length % 4)) % 4)]);

test('messages are signed as the standard says (sample of RFC 5769, 2.4)', () => {
  const username = 'マトリックス';
  const msg = stunMessage(0x0001, Buffer.from('78ad3433c6ad72c029da412e', 'hex'),
    [attr(6, Buffer.from(username)), attr(0x15, Buffer.from('f//499k954d6OL34oL9FSTvy64sA')), attr(0x14, Buffer.from('example.org'))],
    { username, realm: 'example.org', password: 'TheMatrIX' });
  assert.equal(msg.subarray(0, 4).toString('hex'), '00010060');
  assert.equal(msg.subarray(-20).toString('hex'), 'f67024656dd64a3e02b8e0712e85c9a28ca89666');
});

test('a relay with the same secret gives out an address; another secret, or none, is refused', async () => {
  const relay = await fakeRelay({ secret: 's3cret' });
  const open = await fakeRelay({ secret: '', open: true });
  try {
    const at = { host: '127.0.0.1', port: relay.port };
    assert.equal(await checkTurn({ ...at, ...relayLogin('s3cret', 'u1') }), '192.0.2.1:49160');
    await assert.rejects(checkTurn({ ...at, ...relayLogin('other', 'u1') }), /refused \(401 Unauthorized\)/);
    await assert.rejects(checkTurn({ host: '127.0.0.1', port: open.port, ...relayLogin('x', 'u1') }), /did not ask for a password/);
  } finally {
    relay.stop();
    open.stop();
  }
  await assert.rejects(checkTurn({ host: '127.0.0.1', port: relay.port, ...relayLogin('s3cret', 'u1') }, 900), /No answer/);
});
