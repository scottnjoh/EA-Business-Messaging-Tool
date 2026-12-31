import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, stopCluster, sleep } from './helpers.mjs';
import { guestName } from '../src/guests.mjs';

let s, ann, ben, cat, ws, group, call, token, la, lb, lg, pass;
const guest = (method, path, t, json) => s.call(method, `/api/guest/${path}`, { token: t, json });
const ask = (name, link = token) => guest('POST', 'ask', undefined, { token: link, name });
const myCall = async (who) => (await s.rpc(who.token, 'list_calls')).find((c) => c.id === call);
const refused = (p, re) => assert.rejects(p, (e) => re.test(e.message) || assert.fail(e.message));

before(async () => {
  s = await startServer({ TURN_URLS: 'turn:meet.test:3478', TURN_SECRET: 'x' });
  ann = await s.person('ann@x.com', 'Ann Admin');
  ben = await s.person('ben@x.com', 'Ben Member');
  cat = await s.person('cat@x.com', 'Cat Outside');
  ws = (await s.rpc(ann.token, 'list_workspaces'))[0].workspaces.id;
  await s.rpc(ann.token, 'add_workspace_member', { ws, member_email: 'ben@x.com' });
  group = await s.rpc(ann.token, 'create_group', { ws, group_name: 'Secret deal', is_private: true, member_ids: [ben.id], description: null, allow_calls: true, allow_screen_share: true, allow_files: true });
  la = await s.live(ann.token);
  lb = await s.live(ben.token);
});
after(async () => {
  for (const l of [la, lb, lg]) l?.close();
  await s.stop();
  stopCluster();
});

test('names: one clean line', () => {
  assert.equal(guestName('  Grace \n Mbarga\u202E '), 'Grace Mbarga');
  assert.throws(() => guestName(' \u200B '), /Type your name/);
  assert.throws(() => guestName('x'.repeat(61)), /too long/);
  assert.throws(() => guestName({}), /Type your name/);
});

test('only someone in the call can make its link, and it is the same one for everyone', async () => {
  call = await s.rpc(ann.token, 'start_call', { conv: group });
  await refused(s.rpc(ben.token, 'guest_link', { target_call: call, target_meeting: null }), /Join the call first/);
  await refused(s.rpc(cat.token, 'guest_link', { target_call: call, target_meeting: null }), /Join the call first/);
  token = await s.rpc(ann.token, 'guest_link', { target_call: call, target_meeting: null });
  assert.match(token, /^[0-9a-f]{32}$/);
  await s.rpc(ben.token, 'join_call', { call });
  assert.equal(await s.rpc(ben.token, 'guest_link', { target_call: call, target_meeting: null }), token);
});

test('the link shows who invites, not the chat or the call', async () => {
  const r = await guest('POST', 'look', undefined, { token });
  assert.equal(r.status, 200);
  assert.equal(r.body.inviter, 'Ann Admin');
  assert.equal(r.body.live, true);
  assert.ok(!JSON.stringify(r.body).includes('Secret deal') && !JSON.stringify(r.body).includes(call));
  for (const bad of ['0'.repeat(32), "' or 1=1", null, {}]) assert.equal((await guest('POST', 'look', undefined, { token: bad })).status, 404);
});

test('a guest waits, and can do nothing until let in', async () => {
  const r = await ask('Grace Mbarga');
  assert.equal(r.status, 200);
  pass = r.body;
  await la.next((e) => e.k === 'db' && e.t === 'call_guests' && e.new.id === pass.id);
  assert.deepEqual((await myCall(ann)).guests, [{ id: pass.id, name: 'Grace Mbarga', state: 'waiting' }]);
  assert.deepEqual((await guest('GET', 'status', pass.token)).body, { id: pass.id, name: 'Grace Mbarga', call, state: 'waiting' }, 'no names yet');
  lg = await s.live(pass.token, '/api/guest/events');
  assert.deepEqual(Object.keys(lg.hello.presence), [pass.id], 'sees nobody else online');
  assert.equal((await guest('GET', 'ice', pass.token)).status, 403);
  assert.equal((await guest('POST', 'realtime/call-join', pass.token, { cid: lg.cid })).status, 403);
  // The pass is no sign-in: nothing of the company opens with it.
  for (const [m, p] of [['GET', '/api/events'], ['GET', '/api/auth/session'], ['GET', '/api/ice'], ['POST', '/api/rpc/list_profiles'], ['POST', '/api/rpc/list_calls'], ['POST', '/api/realtime/call-join']]) {
    assert.equal((await s.call(m, p, { token: pass.token, json: m === 'POST' ? {} : undefined })).status, 401, p);
  }
  // And a member's sign-in is no guest pass.
  assert.equal((await guest('GET', 'status', ann.token)).status, 401);
});

test('only people in the call can let a guest in', async () => {
  await refused(s.rpc(cat.token, 'answer_guest', { guest: pass.id, let_in: true }), /Join the call first/);
  await s.rpc(ben.token, 'answer_guest', { guest: pass.id, let_in: true });
  await lg.next((e) => e.k === 'db' && e.t === 'call_guests' && e.new.state === 'in');
  const { body } = await guest('GET', 'status', pass.token);
  assert.equal(body.state, 'in');
  assert.deepEqual(body.people.map((p) => p.name).sort(), ['Ann Admin', 'Ben Member', 'Grace Mbarga']);
  assert.ok(!JSON.stringify(body).includes('@') && !JSON.stringify(body).includes('Secret deal'));
  assert.match((await guest('GET', 'ice', pass.token)).body[0].username, new RegExp(`:${pass.id}$`));
});

test('sound and picture: messages pass both ways, stamped with the guest’s own id', async () => {
  for (const [who, l] of [[ann, la], [ben, lb]]) assert.equal((await s.call('POST', '/api/realtime/call-join', { token: who.token, json: { cid: l.cid, callId: call } })).status, 200);
  assert.equal((await guest('POST', 'realtime/call-join', pass.token, { cid: la.cid })).status, 409, 'not someone else’s connection');
  assert.equal((await guest('POST', 'realtime/call-join', pass.token, { cid: lg.cid })).status, 200);
  await la.next((e) => e.k === 'peers' && e.ids.includes(pass.id));
  await guest('POST', 'realtime/call-signal', pass.token, { cid: lg.cid, m: { from: ann.id, kind: 'state', n: 1 } });
  assert.equal((await lb.next((e) => e.k === 'signal' && e.m.n === 1)).m.from, pass.id);
  await s.call('POST', '/api/realtime/call-signal', { token: ann.token, json: { cid: la.cid, callId: call, m: { kind: 'sdp', to: pass.id } } });
  assert.equal((await lg.next((e) => e.k === 'signal')).m.from, ann.id);
});

test('a guest hears nothing of the chat', async () => {
  const before = lg.events.length;
  await s.rpc(ann.token, 'post_message', { conv: group, body: 'between us', parent: null });
  await s.call('POST', '/api/realtime/typing', { token: ann.token, json: { conversationId: group } });
  await sleep(300);
  assert.deepEqual(lg.events.slice(before), []);
});

test('a removed guest is cut off at once and can’t come back in with the same pass', async () => {
  await refused(s.rpc(cat.token, 'remove_guest', { guest: pass.id }), /Join the call first/);
  await s.rpc(ann.token, 'remove_guest', { guest: pass.id });
  const e = await lb.next((x) => x.k === 'peers' && x.gone);
  assert.deepEqual([e.gone, e.ids.includes(pass.id)], [[pass.id], false]);
  assert.equal((await guest('GET', 'status', pass.token)).body.state, 'removed');
  assert.equal((await guest('POST', 'realtime/call-signal', pass.token, { cid: lg.cid, m: {} })).status, 403);
  assert.equal((await guest('POST', 'realtime/call-join', pass.token, { cid: lg.cid })).status, 403);
  await s.rpc(ann.token, 'answer_guest', { guest: pass.id, let_in: true });
  assert.equal((await guest('GET', 'status', pass.token)).body.state, 'removed');
  lg.close();
});

test('a refused guest, one who leaves, and one who closed the page', async () => {
  const [a, b, c] = await Promise.all(['A', 'B', 'C'].map(async (n) => (await ask(n)).body));
  await s.rpc(ann.token, 'answer_guest', { guest: a.id, let_in: false });
  assert.equal((await guest('GET', 'status', a.token)).body.state, 'refused');
  await guest('POST', 'leave', b.token, {});
  const keep = await s.live(c.token, '/api/guest/events');
  await s.app.db.q(`update app.call_guests set seen_at = now() - interval '2 minutes'`);
  await s.app.guests.tidy();
  assert.deepEqual((await myCall(ann)).guests.filter((g) => g.state === 'waiting').map((g) => g.name), ['C'], 'C’s page is still open');
  keep.close();
  await sleep(100);
  await s.app.db.q(`update app.call_guests set seen_at = now() - interval '2 minutes'`);
  await s.app.guests.tidy();
  assert.equal((await guest('GET', 'status', c.token)).body.state, 'left');
});

test('at most ten guests, even asking at the same moment', async () => {
  const r = await Promise.all(Array.from({ length: 13 }, (_, i) => ask(`G${i}`)));
  assert.equal(r.filter((x) => x.status === 200).length, 10);
  assert.match(r.find((x) => x.status !== 200).body.error, /no room for more guests/);
});

test('a stopped link, and a paused company, let nobody ask; the end of the call ends it for guests', async () => {
  const waiting = (await myCall(ann)).guests.find((g) => g.state === 'waiting');
  await s.app.db.q('update public.companies set suspended_at = now()');
  assert.equal((await guest('POST', 'look', undefined, { token })).status, 404);
  await s.app.db.q('update public.companies set suspended_at = null');
  await s.rpc(ben.token, 'stop_guest_link', { target_call: call, target_meeting: null });
  assert.equal((await ask('Late')).status, 404);
  const next = await s.rpc(ann.token, 'guest_link', { target_call: call, target_meeting: null });
  assert.notEqual(next, token);
  await s.app.db.q('update app.call_guests set seen_at = now() where id = $1', [waiting.id]);
  await s.rpc(ann.token, 'leave_call', { call });
  await s.rpc(ben.token, 'leave_call', { call });
  assert.equal((await s.app.db.one('select app.guest_status($1) as r', [waiting.id])).r.state, 'ended');
  assert.equal((await guest('POST', 'look', undefined, { token: next })).status, 404);
  assert.deepEqual((await myCall(ann)).guests.map((g) => [g.name, g.state]), [['Grace Mbarga', 'left']], 'history keeps who was let in');
});

test('a meeting’s link: before, during and after it', async () => {
  const at = (min) => new Date(Date.now() + min * 60_000).toISOString();
  const [m] = (await s.app.db.q('insert into public.meetings (conversation_id, title, agenda, starts_at, duration_min, created_by) values ($1, $2, $3, $4, 30, $5) returning id', [group, 'Kick-off', 'Private agenda', at(120), ann.id])).rows;
  await refused(s.rpc(cat.token, 'guest_link', { target_call: null, target_meeting: m.id }), /over or was cancelled/);
  await refused(s.rpc(ann.token, 'guest_link', { target_call: null, target_meeting: null }), /Choose/);
  const link = await s.rpc(ben.token, 'guest_link', { target_call: null, target_meeting: m.id });
  const look = async () => (await guest('POST', 'look', undefined, { token: link })).body;
  const move = (min) => s.app.db.q('update public.meetings set starts_at = $2 where id = $1', [m.id, at(min)]);
  await s.rpc(ann.token, 'start_call', { conv: group });
  const early = await look();
  assert.deepEqual([early.title, early.inviter, early.live], ['Kick-off', 'Ben Member', false], 'another call two hours before is not the meeting');
  assert.ok(!JSON.stringify(early).includes('Private agenda'));
  assert.match((await ask('Eve', link)).body.error, /hasn’t started/);
  await move(10);
  assert.equal((await look()).live, true);
  assert.equal((await ask('Eve', link)).status, 200);
  await move(-300);
  assert.match((await look()).error, /doesn’t work any more/);
  await move(10);
  // Ben made the link: once he is out of the group, it stops.
  await s.rpc(ann.token, 'remove_member', { conv: group, member: ben.id });
  assert.match((await look()).error, /doesn’t work any more/);
});
