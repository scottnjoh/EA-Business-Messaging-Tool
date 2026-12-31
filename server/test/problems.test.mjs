// "Report a problem": who may send one, what is kept, and that it reaches the owner.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, stopCluster } from './helpers.mjs';

let s, owner, ann, cat, link;
const sent = [];
let broken = false;
const send = (who, b, headers = {}) => s.call('POST', '/api/problem', { token: who.token, json: b, headers });
const ask = async (body) => (await s.call('POST', '/api/console', { token: owner.token, json: body })).body;
const settled = () => new Promise((r) => { setTimeout(r, 60); });

before(async () => {
  s = await startServer({ CONSOLE_URL: 'https://console.example.com' }, { mailer: { mode: 'mailersend', ready: true, send: async (m) => { if (broken) throw new Error('no'); sent.push(m); } } });
  owner = await s.person('owner@house.com', 'Olive Owner');
  ann = await s.person('ann@acme.com', 'Ann Acme');
  cat = await s.person('cat@x.com', 'Cat');
  for (const [who, name] of [[ann, 'Acme Ltd'], [cat, 'Cat Ltd']]) {
    who.ws = await s.rpc(who.token, 'create_company', { company_name: name, country: 'Cameroon', size: '1-10', plan: 'company' });
    who.co = (await s.app.db.one('select company_id as id from public.workspaces where id = $1', [who.ws])).id;
  }
  const chat = (await s.rpc(ann.token, 'list_conversations', { ws: ann.ws }))[0].id;
  const call = await s.rpc(ann.token, 'start_call', { conv: chat });
  link = await s.rpc(ann.token, 'guest_link', { target_call: call, target_meeting: null });
});
after(async () => { await s.stop(); stopCluster(); });

test('a report reaches the owner by email and on the Agents page, for the right client', async () => {
  // Someone else's workspace is not taken on their word.
  const r = await send(ann, { topic: 'call', words: ' No <b>sound</b>\r\nfrom Paul\u0007 ', details: 'line: lost 20%', workspaceId: cat.ws }, { 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  await settled();
  const m = sent.at(-1);
  assert.deepEqual([m.to, m.replyTo, m.subject], ['contact@cm-ea.com', 'ann@acme.com', 'Problem reported: a call (Acme Ltd)']);
  assert.ok(m.html.includes('No &lt;b&gt;sound&lt;/b&gt;') && !m.html.includes('<b>sound'), 'what people type stays text');
  assert.ok(m.text.includes('> from Paul') && m.text.includes('line: lost 20%') && m.text.includes(`https://console.example.com/#/agents/${ann.co}`));
  const [p] = (await ask({ action: 'agents', id: ann.co })).reports;
  assert.deepEqual([p.person, p.email, p.guest, p.topic, p.words, p.device, p.done_at], ['Ann Acme', 'ann@acme.com', false, 'call', 'No <b>sound</b>\nfrom Paul', 'iPhone or iPad', null]);
  assert.equal((await ask({ action: 'agents', id: cat.co })).reports.length, 0);
  assert.equal((await ask({ action: 'overview' })).reports, 1);
});

test('it can be marked as dealt with, and opened again', async () => {
  const [p] = (await ask({ action: 'agents' })).reports;
  await ask({ action: 'reportDone', id: p.id, done: true });
  assert.equal((await ask({ action: 'overview' })).reports, 0);
  assert.ok((await ask({ action: 'agents' })).reports[0].done_at);
  await ask({ action: 'reportDone', id: p.id, done: false });
  assert.equal((await ask({ action: 'overview' })).reports, 1);
  assert.equal((await s.call('POST', '/api/console', { token: ann.token, json: { action: 'reportDone', id: p.id, done: true } })).status, 403);
  assert.match((await ask({ action: 'reportDone', id: 'x' })).error, /no longer exists/);
});

test('a guest can report too, even before being let in; strangers can’t', async () => {
  const g = (await s.call('POST', '/api/guest/ask', { json: { token: link, name: 'Mr Etoa' } })).body;
  const r = await s.call('POST', '/api/guest/problem', { token: g.token, json: { topic: 'sound', words: 'I hear nothing' } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  await settled();
  assert.equal(sent.at(-1).replyTo, undefined);
  const p = (await ask({ action: 'agents', id: ann.co })).reports.find((x) => x.guest);
  assert.deepEqual([p.person, p.email, p.topic], ['Mr Etoa', null, 'sound']);
  assert.equal((await s.call('POST', '/api/problem', { json: { topic: 'call', words: 'hello' } })).status, 401);
  assert.equal((await s.call('POST', '/api/guest/problem', { json: { topic: 'call', words: 'hello' } })).status, 401);
  assert.equal((await send({ token: g.token }, { topic: 'call', words: 'hello' })).status, 401);
});

test('bad or too many reports are refused; one stays even when the email fails', async () => {
  assert.equal((await send(cat, { topic: 'nonsense', words: 'hello' })).status, 400);
  assert.equal((await send(cat, { topic: 'other', words: ' a ' })).status, 400);
  broken = true;
  assert.equal((await send(cat, { topic: 'files', words: 'Upload stops', details: 'x'.repeat(20_000) })).status, 200);
  await settled();
  broken = false;
  const [p] = (await ask({ action: 'agents', id: cat.co })).reports;
  assert.equal(p.words, 'Upload stops');
  assert.equal(p.details.length, 8000);
  for (let i = 0; i < 5; i++) assert.equal((await send(cat, { topic: 'other', words: 'again' })).status, 200);
  assert.equal((await send(cat, { topic: 'other', words: 'again' })).status, 429);
});
