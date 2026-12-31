import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, stopCluster } from './helpers.mjs';

let s, ann, ben, cat, house;
const act = (p, action, body = {}) => s.call('POST', '/api/console', { token: p.token, json: { action, ...body } });
const twoStep = (p, on = true) => s.app.db.q(on ? "insert into app.two_step (user_id, secret, codes) values ($1, 'x', '{}')" : 'delete from app.two_step where user_id = $1', [p.id]);
const add = (by, who, password = 'Sunny4days') => act(by, 'admin_add', { userId: who.id, password });
const remove = (by, who, password = 'Sunny4days') => act(by, 'admin_remove', { userId: who.id, password });

before(async () => {
  s = await startServer({ CONSOLE_URL: 'https://console.meet.test' });
  ann = await s.person('ann@x.com', 'Ann Owner'); // the first account
  ben = await s.person('ben@x.com', 'Ben Colleague');
  cat = await s.person('cat@client.com', 'Cat Client');
  house = (await s.app.db.one('select w.id from public.workspaces w where w.company_id = app.house_company() limit 1')).id;
  await s.app.db.q("insert into public.workspace_members (workspace_id, user_id, role) values ($1, $2, 'admin'), ($1, $3, 'member') on conflict do nothing", [house, ann.id, ben.id]);
});
after(async () => { await s.stop(); stopCluster(); });

test('an administrator adds a colleague, who gets in once two-step sign-in is on', async () => {
  assert.equal((await act(ann, 'overview')).status, 200, 'the only one gets in without two-step sign-in');
  assert.equal((await act(ben, 'administrators')).status, 403);
  assert.equal((await add(ben, ben)).status, 403, 'nobody makes themselves one');
  assert.match((await add(ann, ben)).body.error, /for your own account first/);
  await twoStep(ann);
  assert.match((await add(ann, ben, 'wrong')).body.error, /not your password/);
  assert.match((await add(ann, cat)).body.error, /colleague in your own company/);
  const page = (await act(ann, 'administrators')).body;
  assert.equal(page.me, ann.id);
  assert.deepEqual(page.people.map((p) => [p.name, p.admin, p.two_step]), [['Ann Owner', true, true], ['Ben Colleague', false, false]], 'colleagues only, never a client’s people');

  assert.equal((await add(ann, ben)).status, 200);
  assert.match((await add(ann, ben)).body.error, /already/);
  const [told, welcome] = ['ann@x.com', 'ben@x.com'].map((to) => s.outbox().slice(-2).find((m) => m.to === to));
  assert.match(told.subject, /Ben Colleague is now an administrator/);
  // The new administrator is led to the guided setup. No password is ever in an email.
  assert.match(welcome.subject, /You are now an administrator/);
  assert.ok(welcome.text.includes('https://console.meet.test/#/setup'), welcome.text);
  assert.match(welcome.text, /Nobody is sent a password by email/);
  assert.match((await act(ben, 'overview')).body.error, /need two-step sign-in/);
  await assert.rejects(s.rpc(ben.token, 'platform_overview'), /need two-step sign-in/, 'not through the app either');
  await twoStep(ben);
  assert.equal((await act(ben, 'overview')).status, 200);
  await s.rpc(ben.token, 'platform_overview');
  // Turning it off closes the console again, for the first owner too.
  await twoStep(ann, false);
  assert.equal((await act(ann, 'overview')).status, 403);
  await twoStep(ann);
});

test('access is taken away at once, and one administrator always stays', async () => {
  assert.match((await remove(ben, ben)).body.error, /your own access/);
  assert.match((await remove(ben, ann, 'wrong')).body.error, /not your password/);
  // Both remove each other at the same moment: only one can win.
  const both = await Promise.all([remove(ann, ben), remove(ben, ann)]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 403]);
  const [stays, gone] = both[0].status === 200 ? [ann, ben] : [ben, ann];
  assert.equal((await act(gone, 'overview')).status, 403);
  assert.equal((await act(stays, 'overview')).status, 200);
  const { changes } = (await act(stays, 'administrators')).body;
  assert.deepEqual(changes.map((c) => c.what), ['removed', 'added']);
  assert.equal((await add(stays, gone)).status, 200);
});

test('someone who leaves the company is no administrator any more', async () => {
  await s.rpc(ann.token, 'remove_workspace_member', { ws: house, member: ben.id });
  assert.equal((await act(ben, 'overview')).status, 403);
  const { people, changes } = (await act(ann, 'administrators')).body;
  assert.deepEqual(people.map((p) => p.name), ['Ann Owner']);
  assert.deepEqual([changes[0].what, changes[0].by_name], ['left', null]);
  // The last one keeps access, even without a workspace.
  await s.app.db.q('delete from public.workspace_members where user_id = $1', [ann.id]);
  assert.equal((await act(ann, 'overview')).status, 200);
  await assert.rejects(s.rpc(ben.token, 'update_my_profile', { patch: { role: 'admin' } }).then(async () => { if ((await act(ben, 'overview')).status === 403) throw new Error('still closed'); }), /./);
});

test('an administrator who forgot their password gets a link back to the console; anyone else to the app', async () => {
  const link = async (email, body = {}) => {
    const before = s.outbox().length;
    assert.equal((await s.call('POST', '/api/auth/recover', { json: { email, ...body } })).status, 200);
    for (let i = 0; i < 40 && s.outbox().length === before; i++) await new Promise((r) => setTimeout(r, 25));
    return s.outbox().length > before ? s.outbox().at(-1).text.match(/https:\/\/\S+/)[0] : null;
  };
  const admin = await link('ann@x.com', { console: true });
  assert.match(admin, /^https:\/\/console\.meet\.test\/#\/setup\?token_hash=/);
  assert.match(await link('cat@client.com', { console: true }), /^https:\/\/app\.meet\.test\/#\/reset-password\?token_hash=/, 'not an administrator: the usual page');
  assert.equal(await link('nobody@x.com', { console: true }), null, 'and the answer is the same for an address without an account');
  // The link signs the administrator in to choose a password, without the old one. Two-step sign-in still stands.
  const token = decodeURIComponent(admin.split('token_hash=')[1]);
  const opened = await s.call('POST', '/api/auth/open-link', { json: { token, type: 'recovery', twoStep: true } });
  assert.ok(opened.body.twoStep, 'ann has two-step sign-in: the link alone does not let anyone in');
  assert.equal((await s.call('POST', '/api/auth/open-link', { json: { token, type: 'recovery', twoStep: true } })).status, 400, 'the link works once');
});
