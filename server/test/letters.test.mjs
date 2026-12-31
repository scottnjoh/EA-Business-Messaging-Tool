// The emails that go out by themselves around a free trial.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, stopCluster } from './helpers.mjs';

let s, ann, id;
const mails = (to) => s.outbox().filter((m) => m.to === to);
const run = () => s.app.clients.sendLetters();
const age = (days) => s.app.db.q(`update public.companies set created_at = now() - make_interval(days => $2::int), trial_ends_at = now() + make_interval(days => 15 - $2::int) where id = $1`, [id, days]);
const sentAgo = (days) => s.app.db.q('update app.trial_letters set start_at = now() - make_interval(days => $2::int) where company_id = $1', [id, days]);
const add = async (who, name) => (await s.app.db.one('select company_id as id from public.workspaces where id = $1', [await s.rpc(who.token, 'create_company', { company_name: name, country: 'Cameroon', size: '1-10', plan: 'company' })])).id;

before(async () => {
  s = await startServer();
  await s.person('owner@house.com', 'Olive Owner');
  ann = await s.person('ann@acme.com', 'Ann Acme');
  id = await add(ann, 'Acme Ltd');
});
after(async () => { await s.stop(); stopCluster(); });

test('the contact address learns of a new company once, and a reply reaches the client', async () => {
  assert.equal(await run(), 1);
  assert.equal(await run(), 0);
  const [m, ...more] = mails('contact@cm-ea.com');
  assert.equal(more.length, 0);
  assert.equal(m.subject, 'New company on EA Meet: Acme Ltd');
  assert.equal(m.replyTo, 'ann@acme.com');
  assert.match(m.text, /Ann Acme.*ann@acme\.com/);
});

test('help at the start, after a week, and once the trial is over; replies go to the contact address', async () => {
  const n = mails(ann.email).length;
  await age(1);
  assert.deepEqual([await run(), await run()], [1, 0]);
  assert.match(mails(ann.email).at(-1).subject, /^Three steps/);
  assert.equal(mails(ann.email).at(-1).replyTo, 'contact@cm-ea.com');
  await age(7);
  assert.equal(await run(), 0, 'not two letters on one day');
  await sentAgo(6);
  assert.deepEqual([await run(), await run()], [1, 0]);
  assert.match(mails(ann.email).at(-1).subject, /^Invite a client/);
  await age(15);
  assert.equal(await run(), 0, 'the day it ends');
  await age(17);
  assert.deepEqual([await run(), await run()], [1, 0]);
  assert.match(mails(ann.email).at(-1).subject, /^What was missing/);
  assert.equal(mails(ann.email).length, n + 3);
});

test('a contact email chosen in the console is used instead', async () => {
  await s.app.db.q("update app.platform_settings set contact_email = 'hello@house.com'");
  id = await add(await s.person('cat@x.com', 'Cat'), 'Cat Ltd');
  await run();
  assert.equal(mails('hello@house.com').at(-1).subject, 'New company on EA Meet: Cat Ltd');
  await age(1);
  await run();
  assert.equal(mails('cat@x.com').at(-1).replyTo, 'hello@house.com');
});

test('no letters to a company that pays, or that said stop; opening the link alone stops nothing', async () => {
  const ben = await s.person('ben@x.com', 'Ben');
  id = await add(ben, 'Ben Works');
  await run();
  await age(1);
  await run();
  const link = /https?:\S+\/api\/letters\/stop\?\S+/.exec(mails(ben.email).at(-1).text)[0];
  const path = link.slice(link.indexOf('/api/'));
  const open = (method, p = path) => fetch(s.base + p, { method }).then((r) => r.text());
  const stopped = async () => !!(await s.app.db.one('select stopped_at as t from app.trial_letters where company_id = $1', [id])).t;
  assert.match(await open('GET'), /<form method="post">/);
  assert.match(await open('POST', path.replace(/k=.{8}/, 'k=00000000')), /doesn’t work/);
  assert.match(await open('POST', '/api/letters/stop?c=x&k=y'), /doesn’t work/);
  assert.equal(await stopped(), false);

  await age(7);
  await sentAgo(6);
  await s.app.db.q(`update public.companies set paid_until = now() + interval '30 days' where id = $1`, [id]);
  assert.equal(await run(), 0, 'paid');
  await s.app.db.q('update public.companies set paid_until = null where id = $1', [id]);
  assert.match(await open('POST'), /Done/);
  assert.equal(await stopped(), true);
  assert.equal(await run(), 0, 'stopped');
});
