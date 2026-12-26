// The console's Agents page: what the helpers note down, and that it is only for the owner.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer, stopCluster } from './helpers.mjs';
import { deviceOf, whyNotSent } from '../src/agents.mjs';

let s, owner, ann, cat, acme, catCo, call, link;
let broken = null;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ea-agents-'));
const page = async (id) => {
  const r = await s.call('POST', '/api/console', { token: owner.token, json: { action: 'agents', ...(id ? { id } : {}) } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body;
};
const company = async (who, name) => {
  who.ws = await s.rpc(who.token, 'create_company', { company_name: name, country: 'Cameroon', size: '1-10', plan: 'company' });
  return (await s.app.db.one('select company_id as id from public.workspaces where id = $1', [who.ws])).id;
};
const report = (who, r, callId = call, headers = {}) => s.call('POST', '/api/realtime/call-report', { token: who.token, json: { callId, r }, headers });
const fine = { seconds: 600, people: 1, failed: 0, cut: 0, rough: 0, noMic: false };

before(async () => {
  s = await startServer({ BACKUP_STAMP: path.join(dir, 'last-backup') }, { mailer: { mode: 'mailersend', ready: true, send: async () => { if (broken) throw broken; } } });
  owner = await s.person('owner@house.com', 'Olive Owner');
  ann = await s.person('ann@acme.com', 'Ann Acme');
  cat = await s.person('cat@x.com', 'Cat');
  acme = await company(ann, 'Acme Ltd');
  catCo = await company(cat, 'Cat Ltd');
  const chat = (await s.rpc(ann.token, 'list_conversations', { ws: ann.ws }))[0].id;
  call = await s.rpc(ann.token, 'start_call', { conv: chat });
  link = await s.rpc(ann.token, 'guest_link', { target_call: call, target_meeting: null });
});
after(async () => { await s.stop(); stopCluster(); });

test('only the owner sees it, and only for a real client', async () => {
  assert.equal((await s.call('POST', '/api/console', { token: ann.token, json: { action: 'agents' } })).status, 403);
  assert.equal((await s.call('POST', '/api/console', { token: owner.token, json: { action: 'agents', id: ann.id } })).status, 400);
});

test('emails: each one is counted for its client; a refused one says why, and still fails for the sender', async () => {
  assert.equal((await s.call('POST', '/api/invite', { token: ann.token, json: { workspaceId: ann.ws, email: 'bob@acme.com' } })).status, 200);
  broken = new Error('MailerSend refused the email (422: {"message":"secret detail"})');
  assert.equal((await s.call('POST', '/api/invite', { token: ann.token, json: { workspaceId: ann.ws, email: 'typo@acme.con' } })).status, 502);
  await s.call('POST', '/api/auth/recover', { json: { email: 'cat@x.com' } });
  broken = null;
  const a = await page(acme);
  assert.deepEqual([a.emails.sent, a.emails.failed], [1, 1]);
  assert.deepEqual(a.events.map((e) => [e.helper, e.company_id, e.kind, e.note]), [['emails', acme, 'invite', 'typo@acme.con: MailerSend refused the address']]);
  assert.deepEqual((await page(catCo)).events.map((e) => e.kind), ['recovery'], 'found through the person');
  assert.equal((await page()).events.length, 2);
  assert.equal(JSON.stringify(await page()).includes('secret'), false);
  assert.equal(JSON.stringify(await page()).includes('bob@acme.com'), false, 'no address of an email that went out');
});

test('timed helpers: their last run, and one line when they stop', async () => {
  const job = { fail: false };
  const run = s.app.agents.watch('payments', async () => { if (job.fail) throw new Error('boom'); return 0; });
  const events = async () => (await page()).events.filter((e) => e.helper === 'payments').length;
  await run();
  const [r] = (await page()).runs;
  assert.deepEqual([r.helper, r.ok, r.note], ['payments', true, '']);
  job.fail = true;
  await run(); await run(); await run();
  assert.equal(await events(), 1);
  const bad = (await page()).runs[0];
  assert.equal(bad.ok, false);
  assert.ok(bad.ok_at, 'still knows when it last worked');
  job.fail = false;
  await run();
  assert.equal((await page()).runs[0].ok, true);
  assert.equal((await page(acme)).events.some((e) => e.helper === 'payments'), false, 'not a client’s problem');
});

test('calls: a report counts for the right client, one line per call, and only trouble is listed', async () => {
  assert.equal((await report(ann, fine)).status, 200);
  assert.deepEqual([(await page(acme)).calls.calls, (await page(acme)).calls.bad.length], [1, 0]);
  await report(ann, { ...fine, rough: 20 });
  assert.equal((await page()).calls.bad.length, 0, 'a short rough patch in a long call');
  await report(ann, { ...fine, cut: 31, rough: 1e12, failed: 99, people: 2, seconds: -5, noMic: 'yes' }, call, { 'User-Agent': 'Mozilla/5.0 (Linux; Android 14)' });
  const [b, ...more] = (await page()).calls.bad;
  assert.equal(more.length, 0);
  assert.deepEqual([b.company_id, b.failed, b.cut, b.rough, b.no_mic, b.guest, b.devices], [acme, 2, 31, 86400, false, false, ['Android']]);
  assert.equal(JSON.stringify(b).includes(ann.id), false, 'not who');
  assert.equal((await page(catCo)).calls.calls, 0);
});

test('calls: nobody can report on a call they were not in', async () => {
  await report(cat, { ...fine, failed: 1 });
  assert.equal((await page()).calls.calls, 1);
  assert.equal((await page()).calls.bad[0].failed, 2);
  assert.equal((await report(ann, null)).status, 400);
  assert.equal((await report(ann, fine, 'x')).status, 400);
  assert.equal((await s.call('POST', '/api/realtime/call-report', { json: { callId: call, r: fine } })).status, 401);
});

test('guests: one who gave up waiting shows; one who was let in can report, also just after leaving', async () => {
  const guest = async (method, p, token, json) => s.call(method, `/api/guest/${p}`, { token, json });
  const gone = (await guest('POST', 'ask', undefined, { token: link, name: 'Grace Secretname' })).body;
  assert.equal((await guest('POST', 'realtime/call-report', gone.token, { r: fine })).status, 403);
  await guest('POST', 'leave', gone.token, {});
  const seen = await page(acme);
  assert.equal(seen.calls.unanswered.length, 1);
  assert.equal(JSON.stringify(seen).includes('Secretname'), false);
  const g = (await guest('POST', 'ask', undefined, { token: link, name: 'Gil' })).body;
  await s.rpc(ann.token, 'answer_guest', { guest: g.id, let_in: true });
  await guest('POST', 'leave', g.token, {});
  assert.equal((await guest('POST', 'realtime/call-report', g.token, { callId: 'ignored', r: { ...fine, failed: 1 } })).status, 200);
  assert.equal((await page(acme)).calls.bad[0].guest, true);
  assert.equal((await page(acme)).calls.unanswered.length, 1);
});

test('the last automatic update, and old notes go after 90 days', async () => {
  assert.equal((await page()).update, null);
  fs.writeFileSync(path.join(dir, 'auto-update-last'), '2026-12-26 20:34 UTC: Updated to abc.\n');
  assert.equal((await page()).update, '2026-12-26 20:34 UTC: Updated to abc.');
  await s.app.db.q("update app.helper_events set at = now() - interval '91 days'");
  await s.app.db.q("update app.call_reports set at = now() - interval '89 days'");
  await s.app.agents.tidy();
  const n = await s.app.db.one('select (select count(*)::int from app.helper_events) as e, (select count(*) > 0 from app.call_reports) as c');
  assert.deepEqual([n.e, n.c], [0, true]);
});

test('plain words for errors and devices', () => {
  assert.equal(whyNotSent(new Error('MailerSend refused the email (401: x)')), 'MailerSend refused the server’s key');
  assert.equal(whyNotSent(new Error('MailerSend refused the email (429: x)')), 'MailerSend’s sending limit is reached');
  assert.equal(whyNotSent(new TypeError('fetch failed')), 'The email service did not answer');
  assert.equal(whyNotSent(new Error('The mail server refused (550 user@x)')), 'The email service refused it');
  assert.equal(deviceOf('Mozilla/5.0 (Windows NT 10.0)', 'http://tauri.localhost'), 'Windows app');
  assert.equal(deviceOf('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)'), 'iPhone or iPad');
  assert.equal(deviceOf(undefined, undefined), 'Other device');
});
