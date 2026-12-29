import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, stopCluster } from './helpers.mjs';
import { base32, codeFor, fromBase32, matchStep, stepNow } from '../src/totp.mjs';

let s, ann, secret, codes;
before(async () => {
  s = await startServer();
  ann = await s.person('ann@x.com', 'Ann Admin');
});
after(async () => { await s.stop(); stopCluster(); });
const post = (p, json, token, ip = '10.1.0.1') => s.call('POST', p, { json, token, ip });
const signIn = () => post('/api/auth/sign-in', { email: 'ann@x.com', password: 'Sunny4days', twoStep: true });
/** Codes work once; tests must not wait half a minute for the next one. */
const freshCode = async () => {
  await s.app.db.q('update app.two_step set last_step = 0');
  return codeFor(secret, stepNow());
};

test('codes match the published examples (RFC 6238 and RFC 4648)', () => {
  const key = base32(Buffer.from('12345678901234567890'));
  assert.equal(key, 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  assert.equal(fromBase32(key).toString(), '12345678901234567890');
  for (const [t, code] of [[59, '287082'], [1111111109, '081804'], [1234567890, '005924'], [20000000000, '353130']]) assert.equal(codeFor(key, stepNow(t * 1000)), code);
  assert.equal(matchStep(key, '287082', 59_000 + 30_000), 1, 'half a minute late still counts');
  assert.equal(matchStep(key, '287082', 59_000 + 90_000), null);
});

test('turning it on needs the password and a code from the app', async () => {
  assert.deepEqual((await s.call('GET', '/api/auth/two-step', { token: ann.token })).body, { on: false, codes_left: 0 });
  assert.equal((await post('/api/auth/two-step/start', { password: 'nope' }, ann.token)).status, 400);
  assert.equal((await post('/api/auth/two-step/start', { password: 'Sunny4days' })).status, 401);
  const r = await post('/api/auth/two-step/start', { password: 'Sunny4days' }, ann.token);
  secret = r.body.secret;
  assert.match(r.body.uri, /^otpauth:\/\/totp\/EA%20Meet:ann%40x\.com\?secret=[A-Z2-7]{32}&issuer=EA%20Meet$/);
  assert.ok((await signIn()).body.token, 'shown is not on yet');
  assert.equal((await post('/api/auth/two-step/on', { code: '000000' }, ann.token)).status, 400);
  const on = await post('/api/auth/two-step/on', { code: codeFor(secret, stepNow()) }, ann.token);
  codes = on.body.codes;
  assert.equal(new Set(codes).size, 10);
  assert.match(codes[0], /^[A-Z2-7]{5}-[A-Z2-7]{5}$/);
  const row = await s.app.db.one('select secret, codes from app.two_step');
  assert.equal(JSON.stringify(row).includes(secret), false, 'the key is stored encrypted');
  assert.equal(JSON.stringify(row).includes(codes[0].replace('-', '')), false);
  assert.equal((await post('/api/auth/two-step/start', { password: 'Sunny4days' }, ann.token)).status, 400, 'already on');
});

test('the password alone no longer signs in; password and code do', async () => {
  const first = await signIn();
  assert.deepEqual(Object.keys(first.body), ['twoStep']);
  assert.equal((await s.call('GET', '/api/auth/session', { token: first.body.twoStep })).status, 401, 'the ticket is not a sign-in');
  assert.equal((await post('/api/auth/second-step', { ticket: first.body.twoStep, code: '12345' })).status, 400);
  const code = await freshCode();
  const done = await post('/api/auth/second-step', { ticket: first.body.twoStep, code });
  assert.equal(done.body.user.email, 'ann@x.com');
  assert.equal((await s.call('GET', '/api/auth/session', { token: done.body.token })).status, 200);
  assert.equal((await post('/api/auth/second-step', { ticket: first.body.twoStep, code })).status, 400, 'a ticket works once');
  const again = await signIn();
  assert.equal((await post('/api/auth/second-step', { ticket: again.body.twoStep, code })).status, 400, 'a code works once');
  const old = await post('/api/auth/sign-in', { email: 'ann@x.com', password: 'Sunny4days' });
  assert.equal(old.status, 400);
  assert.match(old.body.error, /Update EA Meet/);
});

test('emailed links, emailed codes and reset links ask for the code too', async () => {
  const kinds = [];
  for (const kind of ['signin', 'recovery']) {
    const { token, code } = await s.app.auth.emailToken(ann.id, kind);
    const r = await post('/api/auth/open-link', { token, type: kind, twoStep: true });
    kinds.push(Object.keys(r.body).join());
    if (code) {
      const c = await s.app.auth.emailToken(ann.id, 'signin');
      kinds.push(Object.keys((await post('/api/auth/verify-code', { email: 'ann@x.com', code: c.code, twoStep: true })).body).join());
    }
  }
  await s.app.db.q(`insert into app.signup_codes (email, code_hash, expires_at) values ('ann@x.com', encode(sha256('ann@x.com:123456'::bytea), 'hex'), now() + interval '1 hour')`);
  kinds.push(Object.keys((await post('/api/signup/verify', { email: 'ann@x.com', code: '123456', twoStep: true })).body).join());
  assert.deepEqual(kinds, ['twoStep', 'twoStep', 'twoStep', 'twoStep']);
});

test('a recovery code works once, in any writing', async () => {
  const t = (await signIn()).body.twoStep;
  assert.ok((await post('/api/auth/second-step', { ticket: t, code: ` ${codes[0].toLowerCase()} ` })).body.token);
  assert.equal((await s.call('GET', '/api/auth/two-step', { token: ann.token })).body.codes_left, 9);
  const t2 = (await signIn()).body.twoStep;
  assert.equal((await post('/api/auth/second-step', { ticket: t2, code: codes[0] })).status, 400);
});

test('guessing is stopped, also across new sign-ins', async () => {
  await freshCode();
  const statuses = [];
  for (let i = 0; i < 3; i += 1) {
    const ticket = (await signIn()).body.twoStep;
    for (let j = 0; j < 5; j += 1) statuses.push((await post('/api/auth/second-step', { ticket, code: '000000' })).status);
  }
  assert.ok(statuses.filter((x) => x === 400).length <= 10, statuses.join());
  assert.equal(statuses.at(-1), 429);
});

test('turning it off needs a code; the owner can do it from the server', async () => {
  // Ann is held back by the guesses above, so a second person shows this part.
  const ben = await s.person('ben@x.com', 'Ben');
  const key = (await post('/api/auth/two-step/start', { password: 'Sunny4days' }, ben.token)).body.secret;
  const { codes: benCodes } = (await post('/api/auth/two-step/on', { code: codeFor(key, stepNow()) }, ben.token)).body;
  assert.equal((await post('/api/auth/two-step/off', { code: '999999' }, ben.token)).status, 400);
  assert.equal((await post('/api/auth/two-step/off', { code: benCodes[3] }, ben.token)).status, 200);
  assert.ok((await post('/api/auth/sign-in', { email: 'ben@x.com', password: 'Sunny4days' })).body.token);
  assert.equal(await s.app.auth.twoStepOff(ann.id, null, true), true);
  assert.ok((await signIn()).body.token);
});
