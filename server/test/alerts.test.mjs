import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { startServer, stopCluster } from './helpers.mjs';
import { encrypt, goodEndpoint, serverKey } from '../src/webpush.mjs';
import { mentions, plain } from '../src/alerts.mjs';

const pushes = [];
let answer = 201;
let s, ann, ben, ws, dm;
/** A pretend phone: it can read what is sent to it, as the browser would. */
function phone(name) {
  const ec = crypto.createECDH('prime256v1');
  ec.generateKeys();
  const auth = crypto.randomBytes(16);
  const h = (key, salt, info, len) => Buffer.from(crypto.hkdfSync('sha256', key, salt, info, len));
  return {
    sub: { endpoint: `https://fcm.googleapis.com/fcm/send/${name}`, keys: { p256dh: ec.getPublicKey().toString('base64url'), auth: auth.toString('base64url') } },
    read(body) {
      const salt = body.subarray(0, 16);
      const theirs = body.subarray(21, 86);
      const ikm = h(ec.computeSecret(theirs), auth, Buffer.concat([Buffer.from('WebPush: info\0'), ec.getPublicKey(), theirs]), 32);
      const d = crypto.createDecipheriv('aes-128-gcm', h(ikm, salt, 'Content-Encoding: aes128gcm\0', 16), h(ikm, salt, 'Content-Encoding: nonce\0', 12));
      d.setAuthTag(body.subarray(-16));
      return JSON.parse(Buffer.concat([d.update(body.subarray(86, -16)), d.final()]).toString().replace(/\x02$/, ''));
    },
  };
}
const benPhone = phone('ben');
const rpc = (who, fn, args) => s.rpc(who.token, fn, args);
const post = (who, body) => rpc(who, 'post_message', { conv: dm, body, parent: null });
const until = async (f) => {
  for (let i = 0; i < 100 && !f(); i += 1) await new Promise((r) => setTimeout(r, 30));
  assert.ok(f(), 'timed out');
};
const quiet = () => new Promise((r) => setTimeout(r, 250));
const on = (level = 'all') => s.call('POST', '/api/push/on', { json: { ...benPhone.sub, level }, token: ben.token });

before(async () => {
  s = await startServer({}, { fetchImpl: async (url, o) => {
    pushes.push({ url, headers: o.headers, ...(url.endsWith('/ben') ? { m: benPhone.read(o.body) } : {}) });
    return new Response(null, { status: answer });
  } });
  ann = await s.person('ann@x.com', 'Ann Admin');
  ben = await s.person('ben@x.com', 'Ben Low');
  ws = (await s.app.db.one('select id from public.workspaces limit 1')).id;
  await s.app.db.q('insert into public.workspace_members (workspace_id, user_id) values ($1, $2), ($1, $3) on conflict do nothing', [ws, ann.id, ben.id]);
  dm = await rpc(ann, 'open_dm', { ws, other: ben.id });
});
after(async () => { await s.stop(); stopCluster(); });

test('scrambling matches the published example (RFC 8291, appendix A)', () => {
  const b = (x) => Buffer.from(x, 'base64url');
  const out = encrypt('When I grow up, I want to be a watermelon', {
    p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  }, { privateKey: b('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw'), salt: b('DGv6ra1nlYgDCS1FRnbzlw') });
  assert.equal(out.toString('base64url'), 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});

test('only the browser makers’ own services can be sent to', async () => {
  for (const ok of ['https://fcm.googleapis.com/fcm/send/a', 'https://updates.push.services.mozilla.com/wpush/v2/a', 'https://web.push.apple.com/a', 'https://wns2-par02p.notify.windows.com/w/?token=a']) assert.equal(goodEndpoint(ok), true, ok);
  for (const no of ['http://fcm.googleapis.com/a', 'https://127.0.0.1/a', 'https://evil.com/fcm.googleapis.com', 'https://fcm.googleapis.com.evil.com/a', 'https://fcm.googleapis.com:8443/a', 'https://xpush.apple.com/a', 'x', undefined]) assert.equal(goodEndpoint(no), false, String(no));
  assert.equal((await s.call('POST', '/api/push/on', { json: { ...benPhone.sub, endpoint: 'https://127.0.0.1/x', level: 'all' }, token: ben.token })).status, 400);
  assert.equal((await s.call('POST', '/api/push/on', { json: { ...benPhone.sub, keys: { p256dh: 'AAAA', auth: 'AAAA' }, level: 'all' }, token: ben.token })).status, 400);
  assert.equal((await s.call('POST', '/api/push/on', { json: { ...benPhone.sub, level: 'all' } })).status, 401);
  assert.equal((await s.app.db.one('select count(*)::int as n from app.push_subs')).n, 0);
});

test('a new message reaches the phone, signed by this server', async () => {
  assert.equal((await on()).status, 200);
  await post(ann, 'Hello **Ben**, see [the plan](https://x.com)');
  await until(() => pushes.length === 1);
  const p = pushes[0];
  assert.deepEqual(p.m, { title: 'Ann Admin', body: 'Hello Ben, see the plan', tag: `msg-${dm}`, ws, conv: dm });
  const [, t, k] = /^vapid t=(.+), k=(.+)$/.exec(p.headers.Authorization);
  assert.equal(k, (await s.call('GET', '/api/push/key', { token: ben.token })).body.key);
  assert.equal(k, serverKey(s.cfg.fileSecret).publicKey, 'the same key after a restart');
  const [h, c, sig] = t.split('.');
  const pub = Buffer.from(k, 'base64url');
  const key = crypto.createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: pub.subarray(1, 33).toString('base64url'), y: pub.subarray(33).toString('base64url') } });
  assert.ok(crypto.verify('sha256', Buffer.from(`${h}.${c}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url')));
  assert.equal(JSON.parse(Buffer.from(c, 'base64url')).aud, 'https://fcm.googleapis.com');
});

test('nothing for your own messages, muted chats, or a level that leaves it out', async () => {
  pushes.length = 0;
  await post(ben, 'my own');
  await rpc(ben, 'set_muted', { conv: dm, is_muted: true });
  await post(ann, 'muted');
  await quiet();
  await rpc(ben, 'set_muted', { conv: dm, is_muted: false });
  await on('none');
  await post(ann, 'none');
  await quiet();
  assert.equal(pushes.length, 0);
  await on('mentions');
  await post(ann, 'a direct message counts');
  await until(() => pushes.length === 1);
  assert.deepEqual([mentions('hi @ben!', 'Ben Low'), mentions('hi @bender', 'Ben Low'), mentions('@everyone look', 'Ben Low'), mentions('ben', 'Ben Low')], [true, false, true, false]);
  assert.equal(plain('x'.repeat(300)).length, 160);
});

test('someone using EA Meet right now gets it there, not on the phone', async () => {
  await on();
  pushes.length = 0;
  const live = await s.live(ben.token);
  await post(ann, 'you are here');
  await quiet();
  assert.equal(pushes.length, 0);
  await s.call('POST', '/api/realtime/presence', { json: { cid: live.cid, status: 'online', hidden: true }, token: ben.token });
  await post(ann, 'phone in your pocket');
  await until(() => pushes.length === 1);
  live.close();
  await quiet();
});

test('a call rings once, and turns into a missed call', async () => {
  pushes.length = 0;
  const id = crypto.randomUUID();
  await s.app.db.q('insert into public.calls (id, conversation_id, started_by) values ($1, $2, $3)', [id, dm, ann.id]);
  await s.app.db.q(`insert into public.call_participants (call_id, user_id, state, invited_by) values ($1, $2, 'ringing', $3)`, [id, ben.id, ann.id]);
  await until(() => pushes.length === 1);
  assert.deepEqual([pushes[0].m.title, pushes[0].m.call, pushes[0].headers.Urgency, pushes[0].headers.TTL], ['Ann Admin is calling', true, 'high', '40']);
  await s.app.db.q('update public.call_participants set updated_at = now() where call_id = $1', [id]);
  await quiet();
  assert.equal(pushes.length, 1);
  await s.app.db.q(`update public.call_participants set state = 'missed' where call_id = $1`, [id]);
  await until(() => pushes.length === 2);
  assert.deepEqual([pushes[1].m.title, pushes[1].m.tag], ['Missed call from Ann Admin', pushes[0].m.tag]);
});

test('reminders and meetings alert once, at their time', async () => {
  await post(ann, 'the numbers');
  const mid = (await s.app.db.one(`select id from public.messages where body = 'the numbers'`)).id;
  await s.app.db.q(`insert into app.saved_messages (user_id, message_id, remind_at) values ($1, $2, now() + interval '1 hour')`, [ben.id, mid]);
  await rpc(ann, 'schedule_meetings', { conv: dm, meeting_title: 'Weekly', meeting_agenda: '', starts: [new Date(Date.now() + 70 * 60_000).toISOString()], duration: 30 });
  await quiet();
  pushes.length = 0;
  await s.app.alerts.checkTimes(Date.now() + 50 * 60_000);
  assert.equal(pushes.length, 0);
  await s.app.alerts.checkTimes(Date.now() + 61 * 60_000);
  assert.deepEqual(pushes.map((p) => `${p.m.title}: ${p.m.body}`).sort(), ['Reminder: the numbers', 'Weekly: Starts in 10 minutes']);
  await s.app.alerts.checkTimes(Date.now() + 62 * 60_000);
  assert.equal(pushes.length, 2);
});

test('alerts are written in the language the person uses', async () => {
  await s.app.db.q("update app.users set lang = 'fr' where id = $1", [ben.id]);
  const { rows: [chan] } = await s.app.db.q("select c.id, c.name from public.conversations c where c.kind = 'channel' and c.workspace_id = $1 limit 1", [ws]);
  await s.app.db.q('insert into public.conversation_members (conversation_id, user_id) values ($1, $2), ($1, $3) on conflict do nothing', [chan.id, ann.id, ben.id]);
  answer = 201;
  await on();
  const before = pushes.length;
  await rpc(ann, 'post_message', { conv: chan.id, body: 'Bonjour @Ben', parent: null });
  await until(() => pushes.length > before);
  assert.equal(pushes.at(-1).m.title, `Ann Admin dans #${chan.name}`);
});

test('a phone that turned alerts off is forgotten, and so is one that signs out', async () => {
  answer = 410;
  await post(ann, 'anyone there?');
  let n = 1;
  for (let i = 0; i < 100 && n; i += 1) {
    await new Promise((r) => setTimeout(r, 30));
    n = (await s.app.db.one('select count(*)::int as n from app.push_subs')).n;
  }
  assert.equal(n, 0);
  answer = 201;
  await on();
  await s.call('POST', '/api/auth/sign-out', { token: ben.token });
  assert.equal((await s.app.db.one('select count(*)::int as n from app.push_subs')).n, 0);
});
