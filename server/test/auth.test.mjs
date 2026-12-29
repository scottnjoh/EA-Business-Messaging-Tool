import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, stopCluster } from './helpers.mjs';

let s;
before(async () => { s = await startServer(); });
after(async () => { await s.stop(); stopCluster(); });

const tokenFrom = (mail) => decodeURIComponent(/token_hash=([^\s"&<]+)/.exec(mail.text)[1]);

test('nothing works without signing in', async () => {
  assert.equal((await s.call('GET', '/api/auth/session')).status, 401);
  assert.equal((await s.call('POST', '/api/rpc/list_workspaces', { json: {} })).status, 401);
  assert.equal((await s.call('GET', '/api/events')).status, 401);
  assert.equal((await s.call('GET', '/api/ice')).status, 401);
  assert.equal((await s.call('POST', '/api/rpc/list_workspaces', { json: {}, token: 'made-up' })).status, 401);
  assert.equal((await s.call('GET', '/api/health')).body.ok, true);
});

test('the first account becomes the owner and chooses a password from its link', async () => {
  const u = await s.app.db.one(`insert into app.users (email, full_name, invited_at) values ('owner@x.com', 'Olive Owner', now()) returning id`);
  const prof = await s.app.db.one('select full_name, role from public.profiles where id = $1', [u.id]);
  assert.deepEqual(prof, { full_name: 'Olive Owner', role: 'admin' });
  const { token } = await s.app.auth.emailToken(u.id, 'invite');
  // A reset link is not an invite link, and the other way round.
  assert.equal((await s.call('POST', '/api/auth/open-link', { json: { token, type: 'recovery' } })).status, 400);
  const opened = await s.call('POST', '/api/auth/open-link', { json: { token, type: 'invite' } });
  assert.equal(opened.status, 200);
  assert.equal(opened.body.user.needsPassword, true);
  // The link works once.
  assert.equal((await s.call('POST', '/api/auth/open-link', { json: { token, type: 'invite' } })).status, 400);
  for (const bad of ['short', 'Abcde1x', 'nouppercase1', 'NOLOWERCASE1', 'NoNumberHere', 'A1' + 'a'.repeat(80), 'Password1', 'P@ssw0rd!', 'Azerty123', 'Welcome2026', 'Aaaaaaaa1', 'Owner2026go']) {
    assert.equal((await s.call('POST', '/api/auth/password', { token: opened.body.token, json: { password: bad } })).status, 400, bad);
  }
  assert.equal((await s.call('POST', '/api/auth/password', { token: opened.body.token, json: { password: 'Sunny1day' } })).status, 200);
  assert.equal((await s.call('GET', '/api/auth/session', { token: opened.body.token })).body.user.needsPassword, false);
  const stored = await s.app.db.one('select password_hash from app.users where id = $1', [u.id]);
  assert.match(stored.password_hash, /^\$2a\$10\$/, 'a bcrypt hash, never the password');
});

test('sign in with a password; wrong ones are refused the same way for any email', async () => {
  const ok = await s.call('POST', '/api/auth/sign-in', { json: { email: '  OWNER@x.com ', password: 'Sunny1day' } });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.user.email, 'owner@x.com');
  const wrong = await s.call('POST', '/api/auth/sign-in', { json: { email: 'owner@x.com', password: 'Sunny1dax' }, ip: '10.1.1.1' });
  const nobody = await s.call('POST', '/api/auth/sign-in', { json: { email: 'nobody@x.com', password: 'Sunny1day' }, ip: '10.1.1.1' });
  assert.deepEqual([wrong.status, wrong.body.error], [400, 'Wrong email or password.']);
  assert.deepEqual(nobody.body, wrong.body);
  // Only a hash of the session token is kept.
  const rows = (await s.app.db.q('select token_hash from app.sessions')).rows;
  assert.ok(rows.length && rows.every((r) => r.token_hash !== ok.body.token && /^[0-9a-f]{64}$/.test(r.token_hash)));
});

test('a password hash made by the old system still signs in', async () => {
  // The old hosted system stored bcrypt hashes of this shape ($2a$10$...). This one is for "OldPassw0rd".
  const h = (await s.app.db.one(`select crypt('OldPassw0rd', gen_salt('bf', 10)) as h`)).h;
  await s.app.db.q(`insert into app.users (email, password_hash, password_set) values ('moved@x.com', $1, true)`, [h]);
  assert.equal((await s.call('POST', '/api/auth/sign-in', { json: { email: 'moved@x.com', password: 'OldPassw0rd' } })).status, 200);
});

test('too many wrong passwords are slowed down', async () => {
  let last;
  for (let i = 0; i < 11; i++) last = await s.call('POST', '/api/auth/sign-in', { json: { email: 'owner@x.com', password: 'nope' }, ip: '10.9.9.9' });
  assert.equal(last.status, 429);
  // ...but not for someone else at another address.
  assert.equal((await s.call('POST', '/api/auth/sign-in', { json: { email: 'owner@x.com', password: 'Sunny1day' }, ip: '10.9.9.10' })).status, 200);
});

test('sign-in email: link or 6-digit code, only for existing accounts', async () => {
  const before = s.outbox().length;
  assert.equal((await s.call('POST', '/api/auth/email-link', { json: { email: 'stranger@x.com' } })).status, 200);
  assert.equal(s.outbox().length, before, 'no email and no account for an unknown address');
  assert.equal((await s.app.db.one(`select count(*)::int as n from app.users where email = 'stranger@x.com'`)).n, 0);

  assert.equal((await s.call('POST', '/api/auth/email-link', { json: { email: 'Owner@x.com' } })).status, 200);
  const mail = s.outbox().at(-1);
  assert.equal(mail.to, 'owner@x.com');
  const code = /code in EA Meet: (\d{6})/.exec(mail.text)[1];
  const linkToken = decodeURIComponent(/#access_token=([^&\s]+)&type=magiclink/.exec(mail.text)[1]);
  assert.ok(mail.text.includes('https://app.meet.test/#access_token='));
  // Asking again within a minute is refused.
  assert.equal((await s.call('POST', '/api/auth/email-link', { json: { email: 'owner@x.com' } })).status, 429);
  // A wrong code, then the right one.
  const wrong = await s.call('POST', '/api/auth/verify-code', { json: { email: 'owner@x.com', code: code === '000000' ? '111111' : '000000' } });
  assert.equal(wrong.status, 400);
  const right = await s.call('POST', '/api/auth/verify-code', { json: { email: 'owner@x.com', code } });
  assert.equal(right.status, 200);
  assert.ok(right.body.token);
  // Code and link are the same one-time pass: both are used up now.
  assert.equal((await s.call('POST', '/api/auth/verify-code', { json: { email: 'owner@x.com', code } })).status, 400);
  assert.equal((await s.call('POST', '/api/auth/open-link', { json: { token: linkToken, type: 'signin' } })).status, 400);
});

test('five wrong codes cancel the code', async () => {
  const u = await s.app.db.one(`insert into app.users (email, password_set) values ('codes@x.com', true) returning id`);
  const { code } = await s.app.auth.emailToken(u.id, 'signin');
  for (let i = 0; i < 5; i++) assert.equal((await s.call('POST', '/api/auth/verify-code', { json: { email: 'codes@x.com', code: 'x' } })).status, 400);
  assert.equal((await s.call('POST', '/api/auth/verify-code', { json: { email: 'codes@x.com', code } })).status, 400);
});

test('password reset by email', async () => {
  const p = await s.person('reset@x.com', 'Rita Reset', 'Before1x');
  assert.equal((await s.call('POST', '/api/auth/recover', { json: { email: 'reset@x.com' } })).status, 200);
  assert.equal((await s.call('POST', '/api/auth/recover', { json: { email: 'unknown@x.com' } })).status, 200);
  const mail = s.outbox().at(-1);
  assert.equal(mail.to, 'reset@x.com');
  assert.ok(mail.text.includes('https://app.meet.test/#/reset-password?token_hash='));
  const opened = await s.call('POST', '/api/auth/open-link', { json: { token: tokenFrom(mail), type: 'recovery' } });
  assert.equal(opened.status, 200);
  assert.equal((await s.call('POST', '/api/auth/password', { token: opened.body.token, json: { password: 'After2years' } })).status, 200);
  assert.equal((await s.call('POST', '/api/auth/sign-in', { json: { email: 'reset@x.com', password: 'Before1x' } })).status, 400);
  assert.equal((await s.call('POST', '/api/auth/sign-in', { json: { email: 'reset@x.com', password: 'After2years' } })).status, 200);
  assert.equal((await s.call('GET', '/api/auth/session', { token: p.token })).status, 401, 'whoever was signed in before is out');
  assert.equal((await s.call('GET', '/api/auth/session', { token: opened.body.token })).status, 200);
  assert.match(s.outbox().at(-1).subject, /password was changed/);
  // The reset link allowed one change without the old password, not a second one.
  assert.equal((await s.call('POST', '/api/auth/password', { token: opened.body.token, json: { password: 'Again3zebras' } })).status, 400);
});

test('changing the password needs the current one, and signs the other devices out', async () => {
  const p = await s.person('change@x.com', 'Cha Change', 'Before1x');
  const other = (await s.call('POST', '/api/auth/sign-in', { json: { email: 'change@x.com', password: 'Before1x' } })).body.token;
  const [here, there] = [await s.live(p.token), await s.live(other)];
  const change = (json) => s.call('POST', '/api/auth/password', { token: p.token, json });
  assert.match((await change({ password: 'After2years' })).body.error, /current password/);
  assert.match((await change({ password: 'After2years', current: 'Wrong1x' })).body.error, /not your password/);
  assert.equal((await s.call('GET', '/api/auth/session', { token: other })).status, 200, 'nothing happened yet');
  assert.equal((await change({ password: 'After2years', current: 'Before1x' })).status, 200);
  assert.equal((await s.call('GET', '/api/auth/session', { token: other })).status, 401);
  await there.next((e) => e.k === 'signed-out');
  assert.equal((await s.call('GET', '/api/auth/session', { token: p.token })).status, 200);
  assert.ok(!here.events.some((e) => e.k === 'signed-out'));
  here.close();
  assert.equal(s.outbox().at(-1).to, 'change@x.com');
  for (let i = 0; i < 10; i++) await change({ password: 'After3zebras', current: 'Wrong1x' });
  assert.equal((await change({ password: 'After3zebras', current: 'After2years' })).status, 429, 'guessing it is slowed down');
});

test('guessing is stopped from many addresses, over many accounts, and all at once', async () => {
  await s.person('target@x.com', 'Ta Target');
  const guess = (email, ip, password = 'nope') => s.call('POST', '/api/auth/sign-in', { json: { email, password }, ip });
  for (let i = 0; i < 50; i++) assert.equal((await guess('target@x.com', `10.20.0.${i}`)).status, 400);
  assert.equal((await guess('target@x.com', '10.20.1.1')).status, 429, 'one account, many addresses');
  for (let i = 0; i < 100; i++) assert.equal((await guess(`nobody${i}@x.com`, '10.21.0.1')).status, 400);
  assert.equal((await guess('nobody@x.com', '10.21.0.1')).status, 429, 'one address, many accounts');
  // Good sign-ins don't count, however many come from one office.
  const t = await s.person('busy@x.com', 'Bu Busy');
  for (let i = 0; i < 60; i++) assert.equal((await guess(t.email, '10.22.0.1', 'Sunny4days')).status, 200);
  // Forty guesses of an emailed code at the same moment: only five are looked at.
  const { code } = await s.app.auth.emailToken(t.id, 'signin');
  const wrong = code === '000000' ? '111111' : '000000';
  await Promise.all(Array.from({ length: 40 }, () => s.call('POST', '/api/auth/verify-code', { json: { email: t.email, code: wrong } })));
  assert.equal((await s.app.db.one('select max(attempts) as n from app.email_tokens where user_id = $1', [t.id])).n, 5);
  assert.equal((await s.call('POST', '/api/auth/verify-code', { json: { email: t.email, code } })).status, 400);
});

test('sign out here, and sign out everywhere', async () => {
  const a = await s.person('multi@x.com', 'Mo Multi');
  const second = (await s.call('POST', '/api/auth/sign-in', { json: { email: 'multi@x.com', password: 'Sunny4days' } })).body.token;
  const third = (await s.call('POST', '/api/auth/sign-in', { json: { email: 'multi@x.com', password: 'Sunny4days' } })).body.token;
  const stream = await s.live(third);
  assert.equal((await s.call('POST', '/api/auth/sign-out', { token: a.token })).status, 200);
  assert.equal((await s.call('GET', '/api/auth/session', { token: a.token })).status, 401);
  assert.equal((await s.call('GET', '/api/auth/session', { token: second })).status, 200);
  assert.equal((await s.call('POST', '/api/auth/sign-out-everywhere', { token: second })).status, 200);
  assert.equal((await s.call('GET', '/api/auth/session', { token: second })).status, 401);
  assert.equal((await s.call('GET', '/api/auth/session', { token: third })).status, 401);
  await stream.next((e) => e.k === 'signed-out');
});

test('browsers at other web addresses are not allowed in', async () => {
  const pre = await s.call('OPTIONS', '/api/auth/sign-in', { headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST' } });
  assert.equal(pre.headers.get('access-control-allow-origin'), null);
  for (const origin of ['https://app.meet.test', 'http://tauri.localhost']) {
    const ok = await s.call('OPTIONS', '/api/auth/sign-in', { headers: { Origin: origin, 'Access-Control-Request-Method': 'POST' } });
    assert.equal(ok.headers.get('access-control-allow-origin'), origin);
  }
});
