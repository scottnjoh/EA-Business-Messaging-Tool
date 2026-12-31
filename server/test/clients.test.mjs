// The console's client side: onboarding, payments, automatic pausing, numbers, instances.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer, stopCluster } from './helpers.mjs';
import { readVersion } from '../src/clients.mjs';

let s, owner, zed;
const stamp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ea-stamp-')), 'last-backup');
const web = { staging: null };
const fetchImpl = async (url, init) => {
  if (!String(url).startsWith('https://staging.meet.test/')) throw new Error('offline');
  assert.ok(init.signal, 'gives up after a while');
  return new Response(JSON.stringify(web.staging), { status: 200 });
};
before(async () => {
  fs.writeFileSync(stamp, '2026-12-24T02:17:00Z\n');
  s = await startServer({ STAGING_URL: 'https://staging.meet.test', BACKUP_STAMP: stamp }, { fetchImpl });
  owner = await s.person('owner@house.com', 'Olive Owner');
  zed = await s.person('zed@other.com', 'Zed Other');
});
after(async () => { await s.stop(); stopCluster(); });

const con = (action, body = {}, who = owner) => s.call('POST', '/api/console', { token: who.token, json: { action, ...body } });
const ok = async (...a) => { const r = await con(...a); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };
const mails = (to) => s.outbox().filter((m) => m.to === to);
const client = async (id) => (await ok('overview')).clients.find((c) => c.id === id);
const accept = async (email, password = 'Sunny4days') => {
  const token = decodeURIComponent(/accept-invite\?token_hash=([^\s"&<]+)/.exec(mails(email).findLast((m) => /accept-invite/.test(m.text)).text)[1]);
  const r = await s.call('POST', '/api/auth/open-link', { json: { token, type: 'invite' } });
  assert.equal(r.status, 200);
  assert.equal((await s.call('POST', '/api/auth/password', { token: r.body.token, json: { password } })).status, 200);
  return { id: r.body.user.id, token: r.body.token, email };
};
const base = { name: 'Nova Ltd', country: 'Cameroon', size: '11-50', plan: 'business', trialDays: 15, admin: { name: 'Nina Nova', email: 'Nina@nova.com' }, colleagues: ['bob@nova.com', 'nina@nova.com', 'zed@other.com'], channels: ['general', 'sales', 'projects'] };
let nova, nina;

test('only the owner can do any of it', async () => {
  for (const a of ['overview', 'instances', 'client', 'onboard', 'resend', 'company', 'payment', 'paid', 'notes', 'places', 'rule', 'plan', 'settings']) assert.equal((await con(a, { id: owner.id }, zed)).status, 403, a);
  assert.equal((await con('constructor')).status, 400);
  await assert.rejects(s.rpc(zed.token, 'platform_set_auto_pause', { on_: true, days: 1 }), /Only the platform owner/);
  await assert.rejects(s.rpc(zed.token, 'platform_record_payment', { co: owner.id, plan: 'company', people: 1, months: 3, amount: 0, reference: '' }), /not available/);
});

test('onboarding makes the whole client in one go, works while registration is closed, and keeps the owner out', async () => {
  await s.app.db.q('update app.platform_settings set signup_open = false');
  const r = await ok('onboard', base);
  nova = r.companyId;
  assert.deepEqual(r.emails.map((e) => [e.email, e.sent]), [['nina@nova.com', true], ['bob@nova.com', true], ['zed@other.com', true]]);
  assert.match(mails('nina@nova.com')[0].subject, /invited to Nova Ltd/);
  assert.match(mails('zed@other.com')[0].subject, /Nova Ltd invited you/, 'someone with an account is asked, not added');
  const c = await client(nova);
  assert.deepEqual([c.name, c.state, c.payment, c.people, c.contact, c.contact_name, c.plan], ['Nova Ltd', 'trial', 'trial', 2, 'nina@nova.com', 'Nina Nova', 'Business']);
  assert.deepEqual(c.setup, { admin_in: false, invited: true, team_in: false, message: false, call: false, paid: false });
  assert.deepEqual(await s.rpc(owner.token, 'list_workspaces').then((w) => w.map((x) => x.workspaces.name).includes('Nova Ltd')), false);

  nina = await accept('nina@nova.com');
  const [w] = await s.rpc(nina.token, 'list_workspaces');
  assert.deepEqual([w.role, w.workspaces.name], ['admin', 'Nova Ltd']);
  nina.ws = w.workspaces.id;
  const list = await s.rpc(nina.token, 'list_conversations', { ws: nina.ws });
  assert.deepEqual(list.map((x) => x.name).sort(), ['general', 'projects', 'sales']);
  assert.equal((await s.rpc(nina.token, 'my_profile')).role, 'member');
  nina.chat = list.find((x) => x.name === 'general').id;
  await s.rpc(nina.token, 'post_message', { conv: nina.chat, body: 'Top secret hello' });
  const all = JSON.stringify([await ok('overview'), await ok('client', { id: nova })]);
  assert.equal(all.includes('secret'), false, 'numbers only');
});

test('onboarding refuses mistakes and leaves nothing behind', async () => {
  const users = async () => (await s.app.db.one('select count(*)::int as n from app.users')).n;
  const n = await users();
  const sent = s.outbox().length;
  for (const [change, re] of [
    [{ name: 'nova ltd' }, /already a company/], [{ name: 'http://x.com' }, /name only/], [{ plan: 'nope' }, /Choose a (plan|server size)/], [{ admin: { name: 'A', email: 'nope' } }, /admin’s email/],
    [{ admin: { name: '', email: 'a@b.com' } }, /admin’s name/], [{ admin: { name: 'Me', email: 'OWNER@house.com' } }, /not yours/], [{ colleagues: ['x@y.com', 'bad address'] }, /not a valid email/],
    [{ channels: ['Bad Name'] }, /Channel names/], [{ trialDays: 16 }, /15 days at most/], [{ trialDays: 'x' }, /numbers/], [{ colleagues: [{ a: 1 }] }, /Bad request/],
    [{ payment: { people: 1, months: 2, amount: 5 } }, /1, 3, 6 or 12/],
    [{ plan: 'enterprise', payment: { people: 1, months: 3, amount: 5 }, colleagues: ['q1@new.com', 'q2@new.com'] }, /covers 1 people/],
    [{ plan: 'enterprise', payment: { months: 3, amount: 5 } }, /how many people/],
  ]) {
    const r = await con('onboard', { ...base, name: 'Fresh Co', admin: { name: 'New', email: 'new@new.com' }, ...change });
    assert.equal(r.status, 400, JSON.stringify(change));
    assert.match(r.body.error, re);
  }
  assert.equal(await users(), n, 'no accounts left over');
  assert.equal(s.outbox().length, sent, 'and no emails went out');
});

test('a client who already paid starts active, with a receipt; an existing account becomes its admin', async () => {
  const r = await ok('onboard', { name: 'Zed Works', plan: 'starter', admin: { name: 'Zed', email: 'zed@other.com' }, payment: { people: 5, months: 3, amount: 100, reference: 'MOMO 77' } });
  const c = await client(r.companyId);
  assert.deepEqual([c.state, c.payment, c.people_limit, c.setup.admin_in, c.setup.paid], ['active', 'paid', 10, true, true]);
  const { orders } = await ok('client', { id: r.companyId });
  assert.deepEqual([orders.length, orders[0].status, orders[0].amount, orders[0].reference], [1, 'paid', 100, 'MOMO 77']);
  assert.ok(mails('zed@other.com').some((m) => /is ready on EA Meet/.test(m.subject)));
  assert.ok(mails('zed@other.com').some((m) => /Payment received/.test(m.subject)));
  assert.equal((await s.rpc(zed.token, 'list_workspaces')).find((w) => w.workspaces.name === 'Zed Works').role, 'admin');
});

test('people, resending an invitation, notes', async () => {
  const { people, days } = await ok('client', { id: nova });
  assert.deepEqual(people.map((p) => [p.email, p.admin, p.joined, !!p.last_day]), [['nina@nova.com', true, true, true], ['bob@nova.com', false, false, false]]);
  assert.equal(days.length, 30);
  assert.deepEqual([days.at(-1).people, days.at(-1).messages, days.at(-1).calls], [1, 1, 0]);
  const before = mails('bob@nova.com').length;
  await ok('resend', { id: nova, userId: people[1].id });
  assert.equal(mails('bob@nova.com').length, before + 1);
  assert.equal((await con('resend', { id: nova, userId: nina.id })).status, 409);
  assert.equal((await con('resend', { id: nova, userId: owner.id })).status, 400);
  await ok('notes', { id: nova, notes: 'Call them in January' });
  assert.equal((await client(nova)).notes, 'Call them in January');
  assert.equal(JSON.stringify(await s.rpc(nina.token, 'company_overview', { ws: nina.ws })).includes('January'), false, 'clients never see notes');
  assert.equal((await con('notes', { id: 'x' })).status, 400);
});

test('activating and deactivating by hand', async () => {
  await ok('company', { id: nova, do: 'pause' });
  await assert.rejects(s.rpc(nina.token, 'post_message', { conv: nina.chat, body: 'x' }), /paused. Contact/);
  assert.match(mails('nina@nova.com').at(-1).subject, /is paused/);
  assert.equal((await client(nova)).pause_reason, 'manual');
  // A payment does not undo a pause made by hand.
  await ok('payment', { id: nova, plan: 'business', people: 10, months: 3, amount: 50, reference: '' });
  assert.equal((await client(nova)).state, 'suspended');
  await ok('company', { id: nova, do: 'resume' });
  assert.equal((await client(nova)).state, 'active');
  await s.rpc(nina.token, 'post_message', { conv: nina.chat, body: 'back' });
  const house = (await ok('overview')).clients.find((c) => c.house);
  assert.equal((await con('company', { id: house.id, do: 'pause' })).status, 400);
  assert.equal((await con('payment', { id: house.id, plan: 'starter', people: 5, months: 3, amount: 5 })).status, 400);
});

test('unpaid clients are paused by themselves only when that is on, after the agreed days, and paying brings them back', async () => {
  const late = (days) => s.app.db.q(`update public.companies set paid_until = now() - make_interval(days => $2::int), trial_ends_at = now() - interval '90 days', grace_until = null where id = $1`, [nova, days]);
  const check = () => s.app.clients.checkPayments();
  await late(30);
  assert.equal((await client(nova)).payment, 'overdue');
  await check();
  assert.equal((await client(nova)).state, 'ended', 'off: nothing happens');

  await ok('rule', { on: true, days: 5 });
  await check();
  assert.equal((await client(nova)).state, 'ended', 'just turned on: they still get the agreed days');
  await late(4);
  await check();
  assert.equal((await client(nova)).state, 'ended', 'four days late, five allowed');
  await late(6);
  assert.equal(await check(), 1);
  let c = await client(nova);
  assert.deepEqual([c.state, c.pause_reason], ['suspended', 'unpaid']);
  assert.match(mails('nina@nova.com').at(-1).text, /wasn’t renewed/);
  await assert.rejects(s.rpc(nina.token, 'post_message', { conv: nina.chat, body: 'x' }), /renew it under Company and billing/);

  // Activated by hand without a payment: not paused again within the agreed days.
  await ok('company', { id: nova, do: 'resume' });
  assert.equal(await check(), 0);
  assert.equal((await client(nova)).state, 'ended');
  await late(6);
  await check();
  await ok('payment', { id: nova, plan: 'business', people: 10, months: 3, amount: 50, reference: 'BANK 1' });
  c = await client(nova);
  assert.deepEqual([c.state, c.payment, c.pause_reason], ['active', 'paid', null], 'paying activates them at once');
  await s.rpc(nina.token, 'post_message', { conv: nina.chat, body: 'thanks' });
  assert.equal((await ok('overview')).clients.find((x) => x.house).state, 'active', 'the house company is never paused');
  assert.equal((await con('rule', { on: true, days: 1000 })).status, 400);
  assert.equal((await con('rule', { on: true, days: 'x' })).status, 400);
});

test('one warning email before a plan or trial ends', async () => {
  await s.app.db.q(`update public.companies set paid_until = now() + interval '3 days' where id = $1`, [nova]);
  const n = () => mails('nina@nova.com').filter((m) => /ends on/.test(m.subject)).length;
  const before = n();
  await s.app.clients.checkPayments();
  await s.app.clients.checkPayments();
  assert.equal(n(), before + 1);
  assert.match(mails('nina@nova.com').at(-1).subject, /^Your EA Meet plan ends on/);
});

test('numbers for the overview, the server and the three instances', async () => {
  const o = await ok('overview');
  assert.equal(o.days.length, 30);
  assert.equal(o.days.at(-1).people, 3, 'owner, Zed and Nina used it today');
  assert.deepEqual([o.settings.auto_pause, o.settings.grace_days, 'only_one' in o.settings], [true, 5, false]);
  assert.deepEqual(o.plans.map((p) => p.id), ['company', 'micro', 'starter', 'team', 'business', 'business-plus', 'enterprise']);
  // Zed's 10 places, Nova's 50, and the house by its people.
  assert.deepEqual([o.room.people, o.room.people_given, o.room.gb], [50, 10 + 50 + o.clients.find((c) => c.house).people, 30]);
  assert.ok(o.system.disk.total > o.system.disk.free && o.system.database > 1e6 && o.system.memory.free > 0);
  assert.deepEqual([o.system.lastBackup, o.system.mail], ['2026-12-24T02:17:00.000Z', 'file']);

  web.staging = { ok: true, people: 2, calls: 1, commit: 'b'.repeat(40), branch: 'staging' };
  const i = (await ok('instances')).instances;
  assert.deepEqual(i.map((x) => [x.lane, x.up]), [['dev', null], ['staging', true], ['main', false]]);
  assert.deepEqual([i[1].branch, i[1].people], ['staging', 2]);
  const h = (await s.call('GET', '/api/health')).body;
  assert.ok(h.ok && h.started_at && 'commit' in h);
});

test('plans and settings can be changed from the console', async () => {
  const o = await ok('overview');
  await ok('plan', { plan: { ...o.plans[0], prices: { 1: 4 } } });
  await ok('settings', { settings: { ...o.settings, currency: 'XAF', server_people: undefined, server_gb: 200 } });
  const after = await ok('overview');
  assert.deepEqual([after.plans[0].prices[1], after.settings.currency, after.settings.auto_pause], [4, 'XAF', true]);
  assert.deepEqual([after.room.people, after.room.gb], [50, 200], 'what isn’t sent stays');
});

test('places in one client’s free trial, and what the server really holds', async () => {
  await s.app.db.q('update app.platform_settings set trial_people = 25, signup_open = true');
  const who = await s.person('tom@trial.com', 'Tom Trial');
  const ws = await s.rpc(who.token, 'create_company', { company_name: 'Trial Ltd', country: 'Cameroon', size: '1-10', plan: 'company' });
  const id = (await s.app.db.one('select company_id as id from public.workspaces where id = $1', [ws])).id;
  const [was, before] = [await client(id), (await ok('overview')).room];
  assert.equal(was.people_limit, 25);
  await ok('places', { id, people: 2 });
  const after = (await ok('overview')).room;
  assert.deepEqual([(await client(id)).people_limit, (await ok('client', { id })).trial_people], [2, 2]);
  assert.deepEqual([after.people_given, after.people_used], [before.people_given - 23, before.people_used], 'promised places change, people don’t');
  const invite = (email) => s.call('POST', '/api/invite', { token: who.token, json: { workspaceId: ws, email } });
  assert.equal((await invite('one@trial.com')).status, 200);
  const full = await invite('two@trial.com');
  assert.match(full.body.error, /covers 2 people/);
  await ok('places', { id, people: 1 });
  assert.equal((await client(id)).people, 2, 'nobody is removed');
  await ok('places', { id, people: null });
  assert.equal((await client(id)).people_limit, 25);
  for (const people of [0, -1, 2.5, 'x', 1e9]) assert.equal((await con('places', { id, people })).status, 400, String(people));
  await ok('payment', { id, plan: 'company', people: 4, months: 1, amount: 0, reference: 'gift' });
  assert.equal((await con('places', { id, people: 50 })).status, 409, 'paid places follow the payment');
  assert.equal((await con('places', { id: (await ok('overview')).clients.find((c) => c.house).id, people: 5 })).status, 409);
});

test('the version comes from Git’s own files', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ea-git-'));
  assert.deepEqual(readVersion(dir), { commit: null, branch: null });
  fs.mkdirSync(path.join(dir, '.git/refs/heads/claude'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.git/HEAD'), 'ref: refs/heads/claude/x\n');
  fs.writeFileSync(path.join(dir, '.git/packed-refs'), `# pack\n${'a'.repeat(40)} refs/heads/claude/x\n`);
  assert.deepEqual(readVersion(dir), { commit: 'a'.repeat(40), branch: 'claude/x' });
  fs.writeFileSync(path.join(dir, '.git/refs/heads/claude/x'), `${'b'.repeat(40)}\n`);
  assert.equal(readVersion(dir).commit, 'b'.repeat(40));
  fs.writeFileSync(path.join(dir, '.git/HEAD'), `${'c'.repeat(40)}\n`);
  assert.deepEqual(readVersion(dir), { commit: 'c'.repeat(40), branch: null });
  fs.rmSync(dir, { recursive: true });
});
