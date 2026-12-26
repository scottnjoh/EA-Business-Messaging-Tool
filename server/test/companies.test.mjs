// Many client companies on one EA Meet: registering, staying apart, joining, limits and payment.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { sleep, startServer, stopCluster } from './helpers.mjs';

let s, owner, acme, globex;
const refused = (p, re) => assert.rejects(p, (e) => (assert.match(e.message, re ?? /./), true));
const lastMail = (to) => s.outbox().filter((m) => m.to === to).at(-1);

/** Registers like the website does: code by email, password, then the company. */
let n = 0;
async function verified(email, name = 'Someone', password = 'Passw0rd') {
  const ip = `10.9.${(n += 1)}.1`;
  const c = await s.call('POST', '/api/signup/code', { json: { email }, ip });
  assert.deepEqual([c.status, c.body], [200, { ok: true }]);
  const code = /^(\d{6}) is your EA Meet code$/.exec(lastMail(email).subject)[1];
  const v = await s.call('POST', '/api/signup/verify', { json: { email, code }, ip });
  assert.equal(v.status, 200, JSON.stringify(v.body));
  if (v.body.user.needsPassword) {
    assert.equal((await s.call('POST', '/api/auth/password', { token: v.body.token, json: { password } })).status, 200);
    await s.rpc(v.body.token, 'update_my_profile', { patch: { full_name: name } });
  }
  return { id: v.body.user.id, email, token: v.body.token };
}
const register = async (who, name, plan = 'company') => ({ ...who, ws: await s.rpc(who.token, 'create_company', { company_name: name, country: 'Cameroon', size: '1-10', plan }) });
const general = async (p) => (await s.rpc(p.token, 'list_conversations', { ws: p.ws })).find((c) => c.name === 'general').id;
const companyId = async (ws) => (await s.app.db.one('select company_id as id from public.workspaces where id = $1', [ws])).id;

before(async () => {
  s = await startServer();
  // Until the platform owner exists, nobody can register (the first account would become the owner).
  assert.equal((await s.call('GET', '/api/site')).body.signup_open, false);
  assert.equal((await s.call('POST', '/api/signup/code', { json: { email: 'early@bird.com' } })).status, 403);
  owner = await s.person('owner@house.com', 'Olive Owner');
  owner.ws = (await s.rpc(owner.token, 'list_workspaces'))[0].workspaces.id;
  acme = await register(await verified('ann@acme.com', 'Ann Acme'), 'Acme Ltd');
  globex = await register(await verified('gus@globex.com', 'Gus Globex'), 'Globex');
});
after(async () => { await s.stop(); stopCluster(); });

test('the website’s information is public and has no invented prices', async () => {
  const { status, body } = await s.call('GET', '/api/site');
  assert.equal(status, 200);
  assert.equal(body.signup_open, true);
  assert.deepEqual(body.plans.map((p) => [p.id, p.price_month]), [['company', null], ['enterprise', null]]);
  assert.equal(JSON.stringify(body).includes('payment_instructions'), false);
});

test('registering makes a company with its own workspace, #general and a trial', async () => {
  const [w] = await s.rpc(acme.token, 'list_workspaces');
  assert.equal(w.workspaces.name, 'Acme Ltd');
  assert.equal(w.role, 'admin');
  assert.deepEqual([w.company.house, w.company.state], [false, 'trial']);
  const c = await s.rpc(acme.token, 'company_overview', { ws: acme.ws });
  assert.deepEqual([c.people, c.people_limit, c.plan_id], [1, 25, 'company']);
  assert.ok(new Date(c.trial_ends_at) > Date.now() + 14 * 86400_000);
  assert.ok(new Date(c.trial_ends_at) < Date.now() + 15.1 * 86400_000, 'a free trial is 15 days at most');
  assert.equal((await s.call('POST', '/api/auth/sign-in', { json: { email: 'ann@acme.com', password: 'Passw0rd' } })).status, 200);
  assert.equal((await s.rpc(acme.token, 'my_profile')).role, 'member', 'a client never becomes the platform owner');
  for (const bad of ['', 'x', 'Visit http://evil.example', 'www.evil.com', '<b>x</b>']) await refused(s.rpc(acme.token, 'create_company', { company_name: bad, country: '', size: '', plan: 'company' }));
  await refused(s.rpc(acme.token, 'create_company', { company_name: 'Fine', country: '', size: '', plan: 'nope' }), /Choose a plan/);
});

test('codes: wrong ones are refused, five tries, one use', async () => {
  const email = 'careful@new.com';
  await s.call('POST', '/api/signup/code', { json: { email }, ip: '10.8.0.1' });
  const code = lastMail(email).subject.slice(0, 6);
  const wrong = code === '000000' ? '000001' : '000000';
  const go = (c) => s.call('POST', '/api/signup/verify', { json: { email, code: c }, ip: '10.8.0.1' });
  for (let i = 0; i < 5; i += 1) assert.equal((await go(wrong)).status, 400);
  assert.equal((await go(code)).status, 400, 'too many tries cancels the code');
  assert.equal((await s.app.db.one('select count(*)::int as n from app.users where email = $1', [email])).n, 0, 'no account without the code');
  assert.equal((await s.call('POST', '/api/signup/code', { json: { email }, ip: '10.8.0.1' })).status, 429, 'one email a minute');
  assert.equal((await s.call('POST', '/api/signup/code', { json: { email: 'nope' } })).status, 400);
});

test('companies can’t see or touch each other', async () => {
  const chat = await general(acme);
  await s.rpc(acme.token, 'post_message', { conv: chat, body: 'Acme secret plan' });
  for (const other of [globex, owner]) {
    assert.deepEqual((await s.rpc(other.token, 'list_conversations', { ws: acme.ws })), []);
    assert.deepEqual((await s.rpc(other.token, 'list_messages', { conv: chat })), []);
    assert.deepEqual((await s.rpc(other.token, 'list_profiles', { ws: acme.ws })), []);
    assert.deepEqual((await s.rpc(other.token, 'list_files', { ws: acme.ws })), []);
    assert.equal(JSON.stringify(await s.rpc(other.token, 'messages_since', { since: '2000-01-01' })).includes('secret'), false);
    await refused(s.rpc(other.token, 'post_message', { conv: chat, body: 'hi' }));
    await refused(s.rpc(other.token, 'join_conversation', { conv: chat }));
    await refused(s.rpc(other.token, 'open_dm', { ws: acme.ws, other: acme.id }));
    await refused(s.rpc(other.token, 'company_overview', { ws: acme.ws }), /Only company admins/);
    await refused(s.rpc(other.token, 'set_domain_join', { ws: acme.ws, allow: true }));
    await refused(s.rpc(other.token, 'place_order', { ws: acme.ws, plan: 'company', people: 5, months: 1 }));
    await refused(s.rpc(other.token, 'create_workspace', { ws_name: 'Sneaky', beside: acme.ws }));
    assert.equal((await s.call('POST', '/api/invite', { token: other.token, json: { email: 'x@y.com', workspaceId: acme.ws } })).status, 403);
  }
  for (const f of ['platform_overview']) await refused(s.rpc(acme.token, f), /Only the platform owner/);
  await refused(s.rpc(acme.token, 'platform_company_action', { co: await companyId(globex.ws), action: 'pause' }), /Only the platform owner/);
  await refused(s.rpc(acme.token, 'platform_save_plan', { plan: { id: 'starter', name: 'Free', storage_gb: 99 } }), /Only the platform owner/);
  await refused(s.rpc(acme.token, 'platform_save_settings', { settings: {} }), /Only the platform owner/);
  await refused(s.rpc(acme.token, 'site_info'));
});

test('live updates and online status stay inside a company', async () => {
  const mine = await s.live(acme.token);
  const theirs = await s.live(globex.token);
  assert.equal(acme.id in theirs.hello.presence, false);
  await s.rpc(acme.token, 'post_message', { conv: await general(acme), body: 'live?' });
  await mine.next((e) => e.k === 'db' && e.t === 'messages');
  await sleep(200);
  assert.equal(theirs.events.some((e) => e.k === 'db' || (e.k === 'presence' && e.userId === acme.id)), false);
  mine.close();
  theirs.close();
});

test('“what’s new” posts never put the platform owner inside a client company', async () => {
  await s.app.db.one(`select public.post_app_update('news', 'c-1') as n`);
  assert.deepEqual((await s.rpc(acme.token, 'list_conversations', { ws: acme.ws })).map((c) => c.name), ['general']);
  assert.equal((await s.app.db.one(`select count(*)::int as n from public.conversation_members m join public.conversations c on c.id = m.conversation_id where c.workspace_id = $1 and m.user_id = $2`, [acme.ws, owner.id])).n, 0);
});

test('someone from another company is asked first, and only they can say yes', async () => {
  assert.equal(await s.rpc(globex.token, 'add_workspace_member', { ws: globex.ws, member_email: 'ann@acme.com' }), false, 'not added behind their back');
  const r = await s.call('POST', '/api/invite', { token: globex.token, json: { email: 'ann@acme.com', workspaceId: globex.ws } });
  assert.deepEqual([r.status, r.body], [200, { ok: true }]);
  assert.equal((await s.rpc(globex.token, 'list_profiles', { ws: globex.ws })).length, 1);
  const mail = lastMail('ann@acme.com');
  const token = decodeURIComponent(/https:\/\/app\.meet\.test\/#\/join\?token=([^\s"&<]+)/.exec(mail.text)[1]);
  assert.equal((await s.call('POST', '/api/invite/accept', { json: { token } })).status, 401);
  assert.equal((await s.call('POST', '/api/invite/accept', { token: owner.token, json: { token } })).status, 403, 'not someone else');
  assert.deepEqual((await s.call('POST', '/api/invite/look', { token: acme.token, json: { token } })).body, { workspace: 'Globex', inviter: 'Gus Globex' });
  assert.deepEqual((await s.call('POST', '/api/invite/accept', { token: acme.token, json: { token } })).body, { workspaceId: globex.ws });
  assert.equal((await s.call('POST', '/api/invite/accept', { token: acme.token, json: { token } })).status, 400, 'once');
  assert.deepEqual((await s.rpc(acme.token, 'list_workspaces')).map((w) => w.workspaces.name).sort(), ['Acme Ltd', 'Globex']);
  assert.deepEqual(await s.rpc(globex.token, 'list_conversations', { ws: acme.ws }), [], 'sharing a colleague shares nothing else');
  await refused(s.rpc(acme.token, 'company_overview', { ws: globex.ws }), /Only company admins/);
  await s.rpc(globex.token, 'remove_workspace_member', { ws: globex.ws, member: acme.id });
});

test('an account without a company isn’t pulled into one either', async () => {
  const lone = await verified('lone@else.com', 'Lone');
  assert.equal(await s.rpc(globex.token, 'add_workspace_member', { ws: globex.ws, member_email: 'lone@else.com' }), false);
  assert.equal((await s.call('POST', '/api/invite', { token: globex.token, json: { email: 'lone@else.com', workspaceId: globex.ws } })).status, 200);
  assert.deepEqual(await s.rpc(lone.token, 'list_workspaces'), []);
  assert.match(lastMail('lone@else.com').text, /#\/join\?token=/);
});

test('colleagues join by their company email address, if an admin allows it', async () => {
  const bob = await verified('bob@acme.com', 'Bob');
  assert.deepEqual(await s.rpc(bob.token, 'joinable_companies'), []);
  await s.rpc(acme.token, 'set_domain_join', { ws: acme.ws, allow: true });
  const [found] = await s.rpc(bob.token, 'joinable_companies');
  assert.equal(found.name, 'Acme Ltd');
  assert.equal(await s.rpc(bob.token, 'join_company', { co: found.id }), acme.ws);
  assert.ok((await s.rpc(bob.token, 'list_conversations', { ws: acme.ws })).some((c) => c.name === 'general'));
  assert.equal((await s.rpc(bob.token, 'list_workspaces'))[0].role, 'member');
  await refused(s.rpc(bob.token, 'set_domain_join', { ws: acme.ws, allow: false }), /Only company admins/);
  // Other addresses don't see it, even ones that look similar.
  for (const e of ['eve@notacme.com', 'eve@acme.com.evil.org', 'eve@mail.acme.com']) {
    const eve = await verified(e, 'Eve');
    assert.deepEqual(await s.rpc(eve.token, 'joinable_companies'), []);
    await refused(s.rpc(eve.token, 'join_company', { co: found.id }), /can’t join/);
  }
  // Removed by an admin: they can't let themselves back in, but an admin can invite them again.
  await s.rpc(acme.token, 'remove_workspace_member', { ws: acme.ws, member: bob.id });
  assert.deepEqual(await s.rpc(bob.token, 'joinable_companies'), []);
  await refused(s.rpc(bob.token, 'join_company', { co: found.id }));
  assert.equal((await s.call('POST', '/api/invite', { token: acme.token, json: { email: 'bob@acme.com', workspaceId: acme.ws } })).status, 200);
  const back = decodeURIComponent(/#\/join\?token=([^\s"&<]+)/.exec(lastMail('bob@acme.com').text)[1]);
  assert.equal((await s.call('POST', '/api/invite/accept', { token: bob.token, json: { token: back } })).status, 200);
  // Open mail services can't be used, and one domain belongs to one company.
  const gm = await register(await verified('someone@gmail.com', 'Gina'), 'Gina Shop');
  await refused(s.rpc(gm.token, 'set_domain_join', { ws: gm.ws, allow: true }), /company email address/);
  const copy = await register(await verified('mallory@acme.com', 'Mallory'), 'Acme Copy');
  await refused(s.rpc(copy.token, 'set_domain_join', { ws: copy.ws, allow: true }), /already uses/);
});

test('client admins add workspaces to their own company only', async () => {
  const ws2 = await s.rpc(acme.token, 'create_workspace', { ws_name: 'Acme Sales', beside: acme.ws });
  assert.equal(await companyId(ws2), await companyId(acme.ws));
  await refused(s.rpc(acme.token, 'create_workspace', { ws_name: 'In the house' }), /Only the owner/);
  assert.equal(await companyId(await s.rpc(owner.token, 'create_workspace', { ws_name: 'House two' })), await companyId(owner.ws));
  // Someone already with the company is added to its other workspace without another email, and counts once.
  assert.equal(await s.rpc(acme.token, 'add_workspace_member', { ws: ws2, member_email: 'bob@acme.com' }), true);
  assert.equal((await s.rpc(acme.token, 'company_overview', { ws: acme.ws })).people, 2);
});

test('ordering and paying: prices from the owner, plan starts when paid, limits follow', async () => {
  await refused(s.rpc(acme.token, 'place_order', { ws: acme.ws, plan: 'company', people: 3, months: 1 }), /price for Company isn’t set/);
  await refused(s.rpc(acme.token, 'place_order', { ws: acme.ws, plan: 'starter', people: 3, months: 1 }), /Choose a plan/); // no longer sold
  await s.rpc(owner.token, 'platform_save_plan', { plan: { id: 'starter', name: 'Starter', summary: 'Small', price_month: '7.50', max_people: '3', storage_gb: 1, listed: true } });
  await refused(s.rpc(owner.token, 'platform_save_settings', { settings: { signup_open: true, trial_days: 16, trial_people: 25, trial_gb: 1, currency: 'xaf', payment_instructions: 'Pay by bank transfer.', contact_email: 'billing@house.com' } }), /15 days at most/);
  await s.rpc(owner.token, 'platform_save_settings', { settings: { signup_open: true, trial_days: 14, trial_people: 25, trial_gb: 1, currency: 'xaf', payment_instructions: 'Pay by bank transfer.', contact_email: 'billing@house.com' } });
  const order = (json, who = acme) => s.call('POST', '/api/billing/order', { token: who.token, json: { workspaceId: who.ws, plan: 'starter', people: 3, months: 6, ...json } });
  assert.equal((await order()).body.people, 3, 'a fixed size says how many places');
  assert.equal((await order({ months: 2 })).status, 400);
  assert.equal((await order({ people: -5 })).status, 400);
  assert.equal((await order({ people: 2.5 })).status, 400);
  const first = (await order()).body;
  const o = (await order({ people: 3 })).body;
  assert.deepEqual([o.amount, o.currency, o.status, o.people], [45, 'XAF', 'open', 3]);
  const all = (await s.rpc(acme.token, 'company_overview', { ws: acme.ws })).orders;
  assert.deepEqual(all.map((x) => x.status), ['open', 'cancelled', 'cancelled'], 'a new order replaces the one waiting');
  await sleep(100);
  assert.match(lastMail('ann@acme.com').text, /FCFA 45\. [\s\S]*Pay by bank transfer\./);
  assert.ok(lastMail('billing@house.com').subject.includes(o.number));

  assert.equal((await s.call('POST', '/api/billing/paid', { token: acme.token, json: { orderId: o.id } })).status, 400, 'clients can’t confirm their own payment');
  assert.equal((await s.call('POST', '/api/billing/paid', { token: owner.token, json: { orderId: first.id } })).status, 400, 'a replaced order can’t be paid');
  assert.equal((await s.call('POST', '/api/billing/paid', { token: owner.token, json: { orderId: o.id, reference: 'BANK-1' } })).status, 200);
  assert.equal((await s.call('POST', '/api/billing/paid', { token: owner.token, json: { orderId: o.id } })).status, 400, 'never twice');
  const c = await s.rpc(acme.token, 'company_overview', { ws: acme.ws });
  assert.deepEqual([c.state, c.people_limit], ['active', 3]);
  assert.ok(new Date(c.paid_until) > Date.now() + 170 * 86400_000);
  // Three paid places: a third person fits, a fourth doesn't, by any way in.
  const invite = (email) => s.call('POST', '/api/invite', { token: acme.token, json: { email, workspaceId: acme.ws } });
  assert.equal((await invite('third@acme.com')).status, 200);
  const sent = s.outbox().length;
  const full = await invite('fourth@acme.com');
  assert.deepEqual([full.status, /covers 3 people/.test(full.body.error)], [400, true]);
  assert.equal(s.outbox().length, sent, 'no email for an invite that can’t work');
  assert.equal((await s.app.db.one(`select count(*)::int as n from app.users where email = 'fourth@acme.com'`)).n, 0);
  const dan = await verified('dan@acme.com', 'Dan');
  await refused(s.rpc(dan.token, 'join_company', { co: c.id }), /covers 3 people/);
  await sleep(100);
  assert.match(lastMail('ann@acme.com').subject, /Payment received/);
});

test('after the trial: reading and chatting go on, growing doesn’t; a paused company writes nothing', async () => {
  const co = await companyId(globex.ws);
  const chat = await general(globex);
  const upload = () => s.rpc(globex.token, 'begin_upload', { conv: chat, file_name: 'a.txt', file_mime: 'text/plain', file_size: 10 });
  await upload();
  await refused(s.rpc(globex.token, 'begin_upload', { conv: chat, file_name: 'a.txt', file_mime: 'text/plain', file_size: 26214401 }));
  await s.app.db.q(`update public.companies set trial_ends_at = now() - interval '1 minute' where id = $1`, [co]);
  assert.equal((await s.rpc(globex.token, 'list_workspaces'))[0].company.state, 'ended');
  await s.rpc(globex.token, 'post_message', { conv: chat, body: 'still here' });
  await refused(upload(), /plan has ended/);
  assert.match((await s.call('POST', '/api/invite', { token: globex.token, json: { email: 'new@globex.com', workspaceId: globex.ws } })).body.error, /plan has ended/);
  await refused(s.rpc(owner.token, 'platform_company_action', { co, action: 'extend_trial' }), /15 days at most/);
  await s.app.db.q(`update public.companies set trial_ends_at = now() + interval '5 days' where id = $1`, [co]);
  await upload();
  await s.rpc(owner.token, 'platform_company_action', { co, action: 'pause' });
  await refused(s.rpc(globex.token, 'post_message', { conv: chat, body: 'x' }), /paused/);
  await refused(s.rpc(globex.token, 'send_message', { conv: chat, body: 'x' }), /paused/);
  await refused(upload(), /paused/);
  assert.equal((await s.rpc(globex.token, 'list_messages', { conv: chat })).length, 1, 'they can still read');
  await s.rpc(owner.token, 'platform_company_action', { co, action: 'resume' });
  await s.rpc(globex.token, 'post_message', { conv: chat, body: 'back' });
  await refused(s.rpc(owner.token, 'platform_company_action', { co: await companyId(owner.ws), action: 'pause' }), /runs EA Meet/);
});

test('file storage stops at the plan’s size, and a trial is smaller than its plan', async () => {
  const chat = await general(globex);
  // Globex is on a trial of a 5 GB plan: trials stop at 1 GB, and at 25 people.
  const c = await s.rpc(globex.token, 'company_overview', { ws: globex.ws });
  assert.deepEqual([c.state, c.storage_gb, c.people_limit], ['trial', 1, 25]);
  await s.app.db.q(`insert into public.files (conversation_id, uploader_id, name, mime, size, storage_key, status)
    select $1, $2, 'big', 'x/y', 26214400, 'k/' || g, 'ready' from generate_series(1, 40) g`, [chat, globex.id]);
  await refused(s.rpc(globex.token, 'begin_upload', { conv: chat, file_name: 'a.txt', file_mime: 'text/plain', file_size: 26214400 }), /used its 1 GB/);
});

test('a year paid at once can cost less than twelve months, never more', async () => {
  const save = (x) => s.rpc(owner.token, 'platform_save_plan', { plan: { id: 'business', name: 'Business', summary: 'B', price_month: 1000, max_people: 50, storage_gb: 10, listed: true, ...x } });
  const site = async () => (await s.call('GET', '/api/site')).body.plans.find((p) => p.id === 'business');
  const year = async (months) => { const o = (await s.call('POST', '/api/billing/order', { token: globex.token, json: { workspaceId: globex.ws, plan: 'business', people: 1, months } })).body; return [o.amount, o.unit_price]; };
  await save({});
  assert.deepEqual([(await site()).price_year, await year(12)], [12000, [12000, 1000]], 'no yearly price: twelve months');
  await save({ price_year: 9000 });
  assert.equal((await site()).price_year, 9000);
  assert.deepEqual([await year(12), await year(6)], [[9000, 750], [6000, 1000]]);
  await refused(save({ price_year: 12001 }), /can’t cost more than twelve months/);
  await save({ price_month: 500 }); // an older app: it doesn't know the yearly price
  assert.deepEqual([(await site()).price_year, await year(12)], [6000, [6000, 500]], 'a year never costs more than twelve months');
  await save({ price_month: '', price_year: '' });
  assert.equal((await site()).price_year, null);
});

test('the owner sees companies and orders, not their messages; registration can be closed', async () => {
  const p = await s.rpc(owner.token, 'platform_overview');
  const a = p.companies.find((c) => c.name === 'Acme Ltd');
  assert.deepEqual([a.contact, a.plan, a.people, a.state, a.orders.length], ['ann@acme.com', 'Starter', 3, 'active', 1]);
  assert.equal(JSON.stringify(p).includes('secret'), false);
  await s.rpc(owner.token, 'platform_save_settings', { settings: { ...p.settings, signup_open: false } });
  assert.equal((await s.call('POST', '/api/signup/code', { json: { email: 'late@late.com' } })).status, 403);
  assert.equal((await s.call('GET', '/api/site')).body.signup_open, false);
  await refused(s.rpc(globex.token, 'create_company', { company_name: 'Second', country: '', size: '', plan: 'company' }), /can’t register/);
});
