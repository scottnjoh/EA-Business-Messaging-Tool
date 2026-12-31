import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, stopCluster, sleep } from './helpers.mjs';

let s, ann, ben, cat, ws, dm, la, lb, lc;
before(async () => {
  s = await startServer();
  ann = await s.person('ann@x.com', 'Ann Admin');
  ben = await s.person('ben@x.com', 'Ben Member');
  cat = await s.person('cat@x.com', 'Cat Outside');
  ws = (await s.rpc(ann.token, 'list_workspaces'))[0].workspaces.id;
  await s.rpc(ann.token, 'add_workspace_member', { ws, member_email: 'ben@x.com' });
  const other = await s.rpc(ann.token, 'create_workspace', { ws_name: 'Second' });
  await s.rpc(ann.token, 'remove_workspace_member', { ws: other, member: ann.id }).catch(() => {});
  dm = await s.rpc(ann.token, 'open_dm', { ws, other: ben.id });
});
after(async () => {
  for (const l of [la, lb, lc]) l?.close();
  await s.stop();
  stopCluster();
});

const none = async (stream, test_, ms = 300) => {
  await sleep(ms);
  assert.equal(stream.events.filter(test_).length, 0);
};

test('online and away: seen by people who share a workspace, not by others', async () => {
  la = await s.live(ann.token);
  assert.deepEqual(la.hello.presence, { [ann.id]: 'online' });
  lc = await s.live(cat.token);
  lb = await s.live(ben.token);
  assert.deepEqual(lb.hello.presence, { [ann.id]: 'online', [ben.id]: 'online' });
  await la.next((e) => e.k === 'presence' && e.userId === ben.id && e.status === 'online');
  assert.equal((await s.call('POST', '/api/realtime/presence', { token: ben.token, json: { cid: lb.cid, status: 'away' } })).status, 200);
  await la.next((e) => e.k === 'presence' && e.userId === ben.id && e.status === 'away');
  await none(lc, (e) => e.k === 'presence' && e.userId !== cat.id);
  // You can't set the status of someone else's connection.
  assert.equal((await s.call('POST', '/api/realtime/presence', { token: cat.token, json: { cid: lb.cid, status: 'online' } })).status, 409);
});

test('a new message reaches the members live, and nobody else', async () => {
  const id = await s.rpc(ann.token, 'post_message', { conv: dm, body: 'secret plan', parent: null });
  const ev = await lb.next((e) => e.k === 'db' && e.t === 'messages' && e.new.id === id);
  assert.deepEqual(ev, { k: 'db', t: 'messages', op: 'INSERT', new: { id, conversation_id: dm }, old: {} });
  assert.ok(!JSON.stringify(lb.events).includes('secret plan'), 'the text itself is never pushed; the app reads it with its own rights');
  await la.next((e) => e.k === 'db' && e.t === 'messages' && e.new.id === id);
  await none(lc, (e) => e.k === 'db');

  await s.rpc(ben.token, 'toggle_reaction', { mid: id, reaction: '🎉' });
  await la.next((e) => e.k === 'db' && e.t === 'reactions' && e.op === 'INSERT' && e.new.message_id === id);
  await s.rpc(ben.token, 'toggle_reaction', { mid: id, reaction: '🎉' });
  await la.next((e) => e.k === 'db' && e.t === 'reactions' && e.op === 'DELETE' && e.old.message_id === id);

  await s.rpc(ben.token, 'mark_read', { conv: dm });
  const read = await la.next((e) => e.k === 'db' && e.t === 'conversation_members' && e.op === 'UPDATE' && e.new.user_id === ben.id);
  assert.deepEqual(Object.keys(read.new).sort(), ['conversation_id', 'last_read_at', 'muted', 'role', 'user_id']);
});

test('being added to and removed from a group is announced to that person', async () => {
  const dan = await s.person('dan@x.com', 'Dan Member');
  await s.rpc(ann.token, 'add_workspace_member', { ws, member_email: 'dan@x.com' });
  const ld = await s.live(dan.token);
  const group = await s.rpc(ann.token, 'create_group', { ws, group_name: 'Deal team', is_private: true, member_ids: [ben.id], description: null, allow_calls: true, allow_screen_share: true, allow_files: true });
  await lb.next((e) => e.k === 'db' && e.t === 'conversation_members' && e.op === 'INSERT' && e.new.conversation_id === group && e.new.user_id === ben.id);
  await none(ld, (e) => e.k === 'db' && (e.new.conversation_id === group || e.new.id === group));
  await s.rpc(ann.token, 'add_members', { conv: group, user_ids: [dan.id] });
  await ld.next((e) => e.k === 'db' && e.t === 'conversation_members' && e.op === 'INSERT' && e.new.user_id === dan.id);
  await s.rpc(ann.token, 'remove_member', { conv: group, member: dan.id });
  await ld.next((e) => e.k === 'db' && e.t === 'conversation_members' && e.op === 'DELETE' && e.old.user_id === dan.id && e.old.conversation_id === group);
  ld.close();
});

test('typing goes to the other members only', async () => {
  assert.equal((await s.call('POST', '/api/realtime/typing', { token: ann.token, json: { conversationId: dm } })).status, 200);
  assert.deepEqual(await lb.next((e) => e.k === 'typing'), { k: 'typing', conversationId: dm, userId: ann.id });
  // An outsider's "typing" is dropped.
  await s.call('POST', '/api/realtime/typing', { token: cat.token, json: { conversationId: dm } });
  await none(la, (e) => e.k === 'typing' && e.userId === cat.id);
  await none(lc, (e) => e.k === 'typing', 50);
});

test('call signalling: members of a live call only, with the sender set by the server', async () => {
  const call = await s.rpc(ann.token, 'start_call', { conv: dm });
  await lb.next((e) => e.k === 'db' && e.t === 'calls' && e.new.id === call);
  await lb.next((e) => e.k === 'db' && e.t === 'call_participants' && e.new.call_id === call);
  const join = (who, stream) => s.call('POST', '/api/realtime/call-join', { token: who.token, json: { cid: stream.cid, callId: call } });
  assert.equal((await join(cat, lc)).status, 403, 'not in the conversation');
  assert.equal((await join(ann, la)).status, 200);
  assert.deepEqual((await la.next((e) => e.k === 'peers' && e.call === call)).ids, [ann.id]);
  assert.equal((await join(ben, lb)).status, 200);
  await la.next((e) => e.k === 'peers' && e.ids.length === 2);
  // Ben pretends to be Ann; the server puts his real id on it.
  const offer = { from: ann.id, sid: 's1', kind: 'sdp', to: ann.id, type: 'offer', sdp: 'v=0...' };
  assert.equal((await s.call('POST', '/api/realtime/call-signal', { token: ben.token, json: { cid: lb.cid, callId: call, m: offer } })).status, 200);
  const got = await la.next((e) => e.k === 'signal');
  assert.deepEqual(got.m, { ...offer, from: ben.id });
  await none(lb, (e) => e.k === 'signal', 100);
  // Not in the room: can't send into it.
  assert.equal((await s.call('POST', '/api/realtime/call-signal', { token: cat.token, json: { cid: lc.cid, callId: call, m: { kind: 'bye' } } })).status, 409);
  // Hanging up: the others are told that you are gone, so they don't wait for you to come back.
  const alone = (after) => la.next((e) => e.k === 'peers' && e.call === call && e.ids.length === 1 && la.events.indexOf(e) > la.events.indexOf(after));
  assert.equal((await s.call('POST', '/api/realtime/call-leave', { token: ben.token, json: { cid: lb.cid, callId: call } })).status, 200);
  const left = await alone(got);
  assert.deepEqual(left.gone, [ben.id]);
  assert.equal((await join(ben, lb)).status, 200);
  await la.next((e) => e.k === 'peers' && e.ids.length === 2 && la.events.indexOf(e) > la.events.indexOf(left));
  // A lost connection takes you out of the room too, but you may be back in a moment.
  lb.close();
  assert.equal((await alone(left)).gone, undefined);
  await la.next((e) => e.k === 'presence' && e.userId === ben.id && e.status === 'offline');
  lb = await s.live(ben.token);
  // Once the call has ended, its channel is closed to everyone.
  await s.rpc(ann.token, 'leave_call', { call });
  await s.rpc(ben.token, 'leave_call', { call }).catch(() => {});
  assert.equal((await join(ben, lb)).status, 403);
});

test('relay servers for calls: your own relay gives each person a short-lived password', async () => {
  assert.deepEqual((await s.call('GET', '/api/ice', { token: ann.token })).body, []);
  const t = await startServer({ TURN_URLS: 'turn:meet.test:3478,turns:meet.test:5349', TURN_SECRET: 'shared-secret', STUN_URLS: 'stun:meet.test:3478' });
  try {
    const p = await t.person('p@x.com', 'P');
    const ice = (await t.call('GET', '/api/ice', { token: p.token })).body;
    assert.deepEqual(ice[0], { urls: ['stun:meet.test:3478'] });
    assert.deepEqual(ice[1].urls, ['turn:meet.test:3478', 'turns:meet.test:5349']);
    const [expiry, uid] = ice[1].username.split(':');
    assert.equal(uid, p.id);
    assert.ok(Number(expiry) > Date.now() / 1000 + 11 * 3600);
    const { createHmac } = await import('node:crypto');
    assert.equal(ice[1].credential, createHmac('sha1', 'shared-secret').update(ice[1].username).digest('base64'), 'what coturn expects');
  } finally {
    await t.stop();
  }
});
