import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, stopCluster, sleep } from './helpers.mjs';

// Ann is the owner (the first account); Ben and Dan are members; Cat is only in another workspace.
let s, ann, ben, cat, dan, ws, other, dm;
before(async () => {
  s = await startServer();
  ann = await s.person('ann@x.com', 'Ann Admin');
  ben = await s.person('ben@x.com', 'Ben Member');
  cat = await s.person('cat@x.com', 'Cat Outside');
  dan = await s.person('dan@x.com', 'Dan Member');
  // A new database starts with one workspace, "Elite Advisors"; the first account is its admin.
  const first = await s.rpc(ann.token, 'list_workspaces');
  assert.deepEqual(first.map((w) => [w.workspaces.name, w.role]), [['Elite Advisors', 'admin']]);
  ws = first[0].workspaces.id;
  assert.equal(await s.rpc(ann.token, 'add_workspace_member', { ws, member_email: 'ben@x.com' }), true);
  assert.equal(await s.rpc(ann.token, 'add_workspace_member', { ws, member_email: 'DAN@x.com' }), true);
  assert.equal(await s.rpc(ann.token, 'add_workspace_member', { ws, member_email: 'nobody@x.com' }), false, 'no account yet: needs an invite');
  other = await s.rpc(ann.token, 'create_workspace', { ws_name: 'Second Company' });
  await s.rpc(ann.token, 'add_workspace_member', { ws: other, member_email: 'cat@x.com' });
});
after(async () => { await s.stop(); stopCluster(); });

const refused = async (promise, pattern) => {
  await assert.rejects(promise, (e) => (pattern ? pattern.test(e.message) : true) && e.status >= 400 && e.status < 500);
};

test('only the owner creates workspaces; members see only their own', async () => {
  await refused(s.rpc(ben.token, 'create_workspace', { ws_name: 'Mine' }));
  const mine = await s.rpc(ben.token, 'list_workspaces');
  assert.deepEqual(mine.map((w) => [w.workspaces.name, w.role]), [['Elite Advisors', 'member']]);
  assert.equal((await s.rpc(ann.token, 'list_workspaces')).length, 2);
  const people = await s.rpc(ben.token, 'list_profiles', { ws });
  assert.deepEqual(people.map((p) => [p.email, p.ws_role]).sort(), [['ann@x.com', 'admin'], ['ben@x.com', 'member'], ['dan@x.com', 'member']]);
  assert.deepEqual(await s.rpc(cat.token, 'list_profiles', { ws }), [], 'an outsider sees nobody');
  assert.equal((await s.rpc(ann.token, 'my_profile')).role, 'admin');
  assert.equal((await s.rpc(ben.token, 'my_profile')).role, 'member');
});

test('direct messages: send, read, edit, react, reply, delete', async () => {
  dm = await s.rpc(ann.token, 'open_dm', { ws, other: ben.id });
  assert.equal(await s.rpc(ben.token, 'open_dm', { ws, other: ann.id }), dm, 'one conversation per pair');
  const id = await s.rpc(ann.token, 'post_message', { conv: dm, body: 'Hi Ben "quoted" \\ back\nline two 👋', parent: null });
  const msg = await s.rpc(ben.token, 'get_message', { mid: id });
  assert.equal(msg.body, 'Hi Ben "quoted" \\ back\nline two 👋');
  assert.equal(msg.author_id, ann.id);
  assert.match(msg.created_at, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?\+00:00$/);
  assert.deepEqual([msg.reactions, msg.files], [[], []]);

  await s.rpc(ben.token, 'toggle_reaction', { mid: id, reaction: '👍' });
  assert.deepEqual((await s.rpc(ann.token, 'get_message', { mid: id })).reactions, [{ emoji: '👍', user_id: ben.id }]);
  await s.rpc(ben.token, 'toggle_reaction', { mid: id, reaction: '👍' });
  assert.deepEqual((await s.rpc(ann.token, 'get_message', { mid: id })).reactions, []);

  // Ben can't change Ann's message; Ann can.
  await s.rpc(ben.token, 'edit_message', { mid: id, new_body: 'hacked' });
  assert.equal((await s.rpc(ann.token, 'get_message', { mid: id })).body.startsWith('Hi Ben'), true);
  await s.rpc(ann.token, 'edit_message', { mid: id, new_body: 'Hi Ben (edited)' });
  const edited = await s.rpc(ben.token, 'get_message', { mid: id });
  assert.equal(edited.body, 'Hi Ben (edited)');
  assert.ok(edited.edited_at);

  const reply = await s.rpc(ben.token, 'post_message', { conv: dm, body: 'Hello Ann', parent: id });
  const list = await s.rpc(ann.token, 'list_messages', { conv: dm });
  assert.deepEqual(list.map((m) => m.id), [id, reply]);
  assert.equal(list[1].parent_id, id);

  await s.rpc(ben.token, 'mark_read', { conv: dm });
  const conv = await s.rpc(ann.token, 'get_conversation', { cid: dm });
  assert.equal(conv.kind, 'dm');
  assert.deepEqual(conv.conversation_members.map((m) => m.user_id).sort(), [ann.id, ben.id].sort());

  assert.deepEqual((await s.rpc(ben.token, 'search_messages', { q: 'edited' })).map((m) => m.id), [id]);
  await refused(s.rpc(ben.token, 'delete_message', { mid: id }), /Only the sender or an admin/);
  await s.rpc(ann.token, 'delete_message', { mid: id });
  const gone = await s.rpc(ben.token, 'get_message', { mid: id });
  assert.equal(gone.body, '');
  assert.ok(gone.deleted_at);
});

test('someone outside the conversation can neither read nor write it', async () => {
  assert.deepEqual(await s.rpc(cat.token, 'list_messages', { conv: dm }), []);
  assert.equal(await s.rpc(cat.token, 'get_conversation', { cid: dm }), null);
  assert.deepEqual(await s.rpc(cat.token, 'search_messages', { q: 'Hello' }), []);
  await refused(s.rpc(cat.token, 'post_message', { conv: dm, body: 'sneaky', parent: null }), /row-level security/);
  await refused(s.rpc(cat.token, 'open_dm', { ws, other: ann.id }), /Not in this workspace/);
  assert.deepEqual(await s.rpc(cat.token, 'list_conversations', { ws }), []);
  assert.deepEqual(await s.rpc(cat.token, 'list_files', { ws }), []);
});

test('channels and groups: admin rules hold', async () => {
  await refused(s.rpc(ben.token, 'create_channel', { ws, channel_name: 'random', is_private: false, description: null }));
  const ch = await s.rpc(ann.token, 'create_channel', { ws, channel_name: 'projects', is_private: false, description: 'Work in progress' });
  const seen = await s.rpc(ben.token, 'list_conversations', { ws });
  assert.ok(seen.find((c) => c.id === ch && c.conversation_members.some((m) => m.user_id === ben.id)), 'everyone is in a public channel');
  const group = await s.rpc(ben.token, 'create_group', { ws, group_name: 'Lunch', is_private: true, member_ids: [dan.id], description: null, allow_calls: true, allow_screen_share: true, allow_files: true });
  const g = await s.rpc(dan.token, 'get_conversation', { cid: group });
  assert.deepEqual(g.conversation_members.map((m) => [m.user_id, m.role]).sort(), [[dan.id, 'member'], [ben.id, 'admin']].sort());
  await refused(s.rpc(dan.token, 'update_conversation', { conv: group, new_name: 'Dinner', new_topic: null, new_is_private: null, new_allow_calls: null, new_allow_screen_share: null, new_allow_files: null, new_posting: null }));
  await s.rpc(ben.token, 'update_conversation', { conv: group, new_name: null, new_topic: null, new_is_private: null, new_allow_calls: null, new_allow_screen_share: null, new_allow_files: null, new_posting: 'admins' });
  await refused(s.rpc(dan.token, 'post_message', { conv: group, body: 'may I?', parent: null }));
  assert.ok(await s.rpc(ben.token, 'post_message', { conv: group, body: 'Admins only now', parent: null }));
  await s.rpc(ben.token, 'set_muted', { conv: group, is_muted: true });
  assert.equal((await s.rpc(ben.token, 'get_conversation', { cid: group })).conversation_members.find((m) => m.user_id === ben.id).muted, true);
});

test('profile: only your own, only the allowed fields', async () => {
  const p = await s.rpc(ben.token, 'update_my_profile', { patch: { full_name: 'Benjamin Member', title: 'Analyst', color: 3, role: 'admin' } });
  assert.deepEqual([p.full_name, p.title, p.color, p.role], ['Benjamin Member', 'Analyst', 3, 'member'], '"role" in the patch is ignored');
  const cleared = await s.rpc(ben.token, 'update_my_profile', { patch: { title: null } });
  assert.deepEqual([cleared.title, cleared.full_name], [null, 'Benjamin Member']);
  await refused(s.rpc(ben.token, 'update_my_profile', { patch: { full_name: '   ' } }));
});

test('only functions meant for the app can be called', async () => {
  for (const [name, args] of [
    ['post_app_update', { body: 'pwned', ref: null }], // server only
    ['handle_new_user', {}], ['on_message_update', {}], // triggers
    ['pg_sleep', { seconds: 1 }], ['version', {}], ['set_config', {}], // not in the public schema
    ['message_json', { m: {} }], // helper with a row argument
    ['does_not_exist', {}],
  ]) {
    const r = await s.call('POST', `/api/rpc/${name}`, { token: ben.token, json: args });
    assert.equal(r.status, 404, name);
  }
  // Odd names never reach the database.
  for (const name of ['list_calls;drop table x', 'List_Calls', 'app.uid', '../x']) {
    assert.equal((await s.call('POST', `/api/rpc/${encodeURIComponent(name)}`, { token: ben.token, json: {} })).status, 404, name);
  }
  // Wrong or injected arguments are refused, not run.
  assert.equal((await s.call('POST', '/api/rpc/list_messages', { token: ben.token, json: { conv: dm, extra: 1 } })).status, 404);
  assert.equal((await s.call('POST', '/api/rpc/list_messages', { token: ben.token, json: { conv: "x'); drop table public.messages; --" } })).status, 400);
  assert.equal((await s.call('POST', '/api/rpc/list_messages', { token: ben.token, json: { conv: { a: 1 } } })).status, 400);
  assert.equal((await s.call('POST', '/api/rpc/list_messages', { token: ben.token, json: [dm] })).status, 400);
  assert.ok((await s.rpc(ben.token, 'list_messages', { conv: dm })).length >= 2, 'the table is still there');
  // The server's own tables are out of reach even through a function that reads tables.
  assert.equal((await s.app.db.one(`select has_table_privilege('ea_user', 'app.users', 'select') as ok`)).ok, false);
  assert.equal((await s.app.db.one(`select has_table_privilege('ea_user', 'app.sessions', 'select') as ok`)).ok, false);
});

test('one request never leaks its identity into the next', async () => {
  // Many requests from two people at once, through a pool of a few shared database connections.
  const jobs = [];
  for (let i = 0; i < 60; i++) {
    const who = i % 2 ? ann : ben;
    jobs.push(s.rpc(who.token, 'my_profile').then((p) => assert.equal(p.id, who.id)));
  }
  await Promise.all(jobs);
  // A failed request leaves nothing behind either.
  await refused(s.rpc(cat.token, 'post_message', { conv: dm, body: 'x', parent: null }));
  const after = await s.app.db.one(`select current_user as u, current_setting('app.user_id', true) as uid`);
  assert.equal(after.u, 'ea_meet');
  assert.ok(!after.uid);
});

test('calls: start, ring, join, notes, history', async () => {
  const call = await s.rpc(ann.token, 'start_call', { conv: dm });
  await s.rpc(ann.token, 'ring', { call, user_ids: [ben.id] });
  let calls = await s.rpc(ben.token, 'list_calls');
  assert.equal(calls[0].id, call);
  assert.equal(calls[0].call_participants.find((p) => p.user_id === ben.id).state, 'ringing');
  assert.deepEqual(await s.rpc(cat.token, 'list_calls'), []);
  await s.rpc(ben.token, 'join_call', { call });
  await s.rpc(ben.token, 'call_heartbeat', { call });
  const note = await s.rpc(ben.token, 'save_call_note', { call, note_id: null, note_body: 'Follow up on Friday' });
  assert.equal((await s.rpc(ben.token, 'get_call_note', { note })).body, 'Follow up on Friday');
  assert.deepEqual(await s.rpc(ann.token, 'list_call_notes', { call }), [], 'notes are private');
  await s.rpc(ann.token, 'leave_call', { call });
  await s.rpc(ben.token, 'leave_call', { call });
  calls = await s.rpc(ben.token, 'list_calls');
  assert.ok(calls[0].ended_at);
  await s.rpc(ben.token, 'hide_calls', { call_ids: [call] });
  assert.deepEqual(await s.rpc(ben.token, 'list_calls'), []);
  assert.equal((await s.rpc(ann.token, 'list_calls')).length, 1, 'only hidden for Ben');
  assert.equal((await s.rpc(ben.token, 'list_call_notes', { call })).length, 1, 'notes are kept after the call');
});

test('meetings', async () => {
  const starts = new Date(Date.now() + 3 * 864e5).toISOString();
  const m = await s.rpc(ann.token, 'schedule_meeting', { conv: dm, meeting_title: 'Weekly review', meeting_agenda: 'Numbers', starts, duration: 30 });
  const list = await s.rpc(ben.token, 'list_meetings', { since: new Date(Date.now() - 864e5).toISOString() });
  assert.deepEqual(list.map((x) => [x.id, x.title, x.duration_min]), [[m, 'Weekly review', 30]]);
  assert.deepEqual(await s.rpc(cat.token, 'list_meetings', { since: new Date(0).toISOString() }), []);
  await s.rpc(ann.token, 'cancel_meeting', { m });
  assert.ok((await s.rpc(ben.token, 'list_meetings', { since: new Date(0).toISOString() }))[0].cancelled_at);
});

test('the #ea-meet-updates channel is posted to by the server only', async () => {
  const n = await s.app.db.one(`select public.post_app_update('🚀 New things', 'ref-1') as n`);
  assert.equal(n.n, 2, 'one post per workspace');
  assert.equal((await s.app.db.one(`select public.post_app_update('🚀 New things', 'ref-1') as n`)).n, 0, 'never twice');
  const convs = await s.rpc(ben.token, 'list_conversations', { ws });
  const updates = convs.find((c) => c.name === 'ea-meet-updates');
  assert.equal(updates.posting, 'admins');
  assert.equal((await s.rpc(ben.token, 'list_messages', { conv: updates.id })).at(-1).body, '🚀 New things');
  await refused(s.rpc(ben.token, 'post_message', { conv: updates.id, body: 'me too', parent: null }));
  await sleep(10);
});
