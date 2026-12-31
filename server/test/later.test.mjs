import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, stopCluster } from './helpers.mjs';
import { sendDue } from '../src/later.mjs';

// Repeating meetings, messages sent later, saved messages. Ann is the admin; Cat is an outsider.
let s, ann, ben, cat, ws, dm;
const inDays = (n) => new Date(Date.now() + n * 864e5).toISOString();
const refused = (p, pattern) => assert.rejects(p, (e) => pattern.test(e.message) && e.status >= 400 && e.status < 500);
before(async () => {
  s = await startServer();
  ann = await s.person('ann@x.com', 'Ann Admin');
  ben = await s.person('ben@x.com', 'Ben Member');
  cat = await s.person('cat@x.com', 'Cat Outside');
  ws = (await s.rpc(ann.token, 'list_workspaces'))[0].workspaces.id;
  await s.rpc(ann.token, 'add_workspace_member', { ws, member_email: 'ben@x.com' });
  dm = await s.rpc(ann.token, 'open_dm', { ws, other: ben.id });
});
after(async () => { await s.stop(); stopCluster(); });

test('a repeating meeting: every date is a meeting; cancel one, or this and the later ones', async () => {
  const starts = [2, 9, 16, 23].map(inDays);
  const id = await s.rpc(ann.token, 'schedule_meetings', { conv: dm, meeting_title: 'Weekly sync', meeting_agenda: '', starts, duration: 30 });
  const list = async () => (await s.rpc(ben.token, 'list_meetings', { since: new Date().toISOString() })).filter((m) => m.title === 'Weekly sync');
  const all = await list();
  assert.equal(all[0].id, id);
  assert.deepEqual(all.map((m) => new Date(m.starts_at).toISOString()), starts);
  assert.equal(new Set(all.map((m) => m.series_id)).size, 1);
  assert.ok(all[0].series_id);
  // The other person did not organise it, so may not cancel it.
  await refused(s.rpc(ben.token, 'cancel_meeting_series', { m: all[1].id }), /organiser or an admin/);
  await s.rpc(ann.token, 'cancel_meeting', { m: all[1].id });
  assert.deepEqual((await list()).map((m) => !!m.cancelled_at), [false, true, false, false]);
  await s.rpc(ann.token, 'cancel_meeting_series', { m: all[2].id });
  assert.deepEqual((await list()).map((m) => !!m.cancelled_at), [false, true, true, true], 'earlier dates stay');
  await refused(s.rpc(cat.token, 'schedule_meetings', { conv: dm, meeting_title: 'x', meeting_agenda: '', starts, duration: 30 }), /./);
  await refused(s.rpc(ann.token, 'schedule_meetings', { conv: dm, meeting_title: 'x', meeting_agenda: '', starts: [], duration: 30 }), /60 times/);
  await refused(s.rpc(ann.token, 'schedule_meetings', { conv: dm, meeting_title: 'x', meeting_agenda: '', starts: Array(61).fill(inDays(1)), duration: 30 }), /60 times/);
});

test('a message sent later is private until its time, then posted once as its writer', async () => {
  const live = await s.live(ben.token);
  const id = await s.rpc(ann.token, 'schedule_message', { conv: dm, body: 'See you at nine', send_at: inDays(1) });
  assert.deepEqual((await s.rpc(ann.token, 'list_scheduled_messages')).map((m) => [m.id, m.body, m.error]), [[id, 'See you at nine', null]]);
  assert.deepEqual(await s.rpc(ben.token, 'list_scheduled_messages'), []);
  await s.rpc(ben.token, 'delete_scheduled_message', { mid: id });
  assert.equal((await s.rpc(ann.token, 'list_scheduled_messages')).length, 1, 'only its writer can delete it');
  await refused(s.rpc(cat.token, 'schedule_message', { conv: dm, body: 'x', send_at: inDays(1) }), /Not a member/);
  await refused(s.rpc(ann.token, 'schedule_message', { conv: dm, body: 'x', send_at: inDays(-1) }), /future/);

  assert.equal(await sendDue(s.app.db), 0, 'not its time yet');
  await s.app.db.q(`update app.scheduled_messages set send_at = now() - interval '1 second'`);
  const sent = await Promise.all([sendDue(s.app.db), sendDue(s.app.db)]);
  assert.equal(sent[0] + sent[1], 1, 'sent once, also when two checks run together');
  const got = await s.rpc(ben.token, 'list_messages', { conv: dm });
  assert.deepEqual(got.map((m) => [m.author_id, m.body]), [[ann.id, 'See you at nine']]);
  await live.next((e) => e.k === 'db' && e.t === 'messages');
  assert.equal(live.events.some((e) => e.t === 'scheduled_messages'), false, 'the other person hears nothing about it before');
  assert.deepEqual(await s.rpc(ann.token, 'list_scheduled_messages'), []);
  live.close();
});

test('a message that can no longer be posted waits with the reason, and does not stop the others', async () => {
  const ch = await s.rpc(ann.token, 'create_channel', { ws, channel_name: 'notes', is_private: false, description: null });
  await s.rpc(ben.token, 'join_conversation', { conv: ch });
  await s.rpc(ben.token, 'schedule_message', { conv: ch, body: 'From Ben', send_at: inDays(1) });
  await s.rpc(ann.token, 'schedule_message', { conv: ch, body: 'From Ann', send_at: inDays(2) });
  await s.rpc(ben.token, 'leave_conversation', { conv: ch });
  await s.app.db.q(`update app.scheduled_messages set send_at = send_at - interval '3 days'`);
  assert.equal(await sendDue(s.app.db), 1);
  assert.deepEqual((await s.rpc(ann.token, 'list_messages', { conv: ch })).map((m) => m.body), ['From Ann']);
  const [stuck] = await s.rpc(ben.token, 'list_scheduled_messages');
  assert.equal(stuck.body, 'From Ben');
  assert.match(stuck.error, /can’t post/);
  assert.equal(await sendDue(s.app.db), 0, 'not tried again on its own');
});

test('saved messages and reminders are private and follow the message', async () => {
  const id = await s.rpc(ann.token, 'post_message', { conv: dm, body: 'The budget is 40', parent: null });
  const live = await s.live(ben.token);
  await s.rpc(ben.token, 'save_message', { mid: id });
  await live.next((e) => e.k === 'db' && e.t === 'saved_messages');
  live.close();
  const at = inDays(1);
  await s.rpc(ben.token, 'save_message', { mid: id, remind: at });
  const [x, ...more] = await s.rpc(ben.token, 'list_saved_messages');
  assert.equal(more.length, 0, 'saving again changes the reminder');
  assert.equal(x.message.body, 'The budget is 40');
  assert.equal(new Date(x.remind_at).toISOString(), at);
  assert.deepEqual(await s.rpc(ann.token, 'list_saved_messages'), []);
  await refused(s.rpc(cat.token, 'save_message', { mid: id }), /isn’t available/);
  await refused(s.rpc(ben.token, 'save_message', { mid: id, remind: inDays(-1) }), /future/);
  await s.rpc(ann.token, 'delete_message', { mid: id });
  assert.deepEqual(await s.rpc(ben.token, 'list_saved_messages'), []);
  const other = await s.rpc(ann.token, 'post_message', { conv: dm, body: 'Another', parent: null });
  await s.rpc(ben.token, 'save_message', { mid: other });
  await s.rpc(ben.token, 'unsave_message', { mid: other });
  assert.deepEqual(await s.rpc(ben.token, 'list_saved_messages'), []);
});
