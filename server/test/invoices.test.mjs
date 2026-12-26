// The price per person, and self-service invoices: pro forma, payment reference, final invoice.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { sleep, startServer, stopCluster } from './helpers.mjs';

let s, owner, ann, bob;
const DAY = 86_400_000;
const company = async (email, name) => {
  const p = await s.person(email, name);
  p.ws = await s.rpc(p.token, 'create_company', { company_name: `${name} Ltd`, country: 'Cameroon', size: '1-10', plan: 'company' });
  p.co = (await s.app.db.one('select company_id as id from public.workspaces where id = $1', [p.ws])).id;
  return p;
};
const con = (action, json, who = owner) => s.call('POST', '/api/console', { token: who.token, json: { action, ...json } });
const order = (who, people, months, more) => s.call('POST', '/api/billing/order', { token: who.token, json: { workspaceId: who.ws, plan: 'company', people, months, ...more } });
const say = (who, orderId, reference, paidFrom) => s.call('POST', '/api/billing/reference', { token: who.token, json: { workspaceId: who.ws, orderId, reference, paidFrom } });
const view = (who) => s.rpc(who.token, 'company_overview', { ws: who.ws });
const mails = async (to) => { await sleep(80); return s.outbox().filter((m) => m.to === to); };
const SELLER = { name: 'Elite Advisors SARL', address: 'Rue 1, Douala', rccm: 'RC/DLA/2020/B/1', niu: 'M012345678901A', phone: '+237 600 00 00 00', mtn: '677 00 00 00', mtn_name: 'ELITE ADVISORS', evil: 'x' };

before(async () => {
  s = await startServer({ CONSOLE_URL: 'https://console.meet.test' });
  owner = await s.person('scotty@house.com', 'Scotty');
  await s.app.db.q("update public.profiles set role = 'admin' where id = $1", [owner.id]);
  ann = await company('ann@acme.com', 'Acme');
  bob = await company('bob@bolt.com', 'Bolt');
});
after(async () => { await s.stop(); stopCluster(); });

test('the price: 7,000 for up to 4 people, 2,000 for each extra person, a year for 11.25 months', async () => {
  const plan = (await con('overview')).body.plans.find((p) => p.id === 'company');
  assert.deepEqual([plan.base_people, plan.max_people, plan.price_month], [4, 100, null]);
  assert.match((await con('plan', { plan: { ...plan, price_month: 7000, extra_month: null } })).body.error, /both prices/);
  assert.match((await con('plan', { plan: { ...plan, price_month: 7000, extra_month: 2000, extra_year: 24001 } })).body.error, /twelve months/);
  await con('settings', { settings: { ...(await con('overview')).body.settings, currency: 'XAF', contact_email: 'billing@house.com' } });
  assert.equal((await con('plan', { plan: { ...plan, price_month: 7000, price_year: 78750, extra_month: 2000, extra_year: 22500 } })).status, 200);
  const got = {};
  for (const [people, months] of [[1, 1], [4, 1], [5, 1], [10, 3], [100, 1], [4, 12], [10, 12], [100, 12]]) {
    const o = (await order(ann, people, months)).body;
    got[`${people}x${months}`] = [o.people, o.amount];
  }
  assert.deepEqual(got, { '1x1': [4, 7000], '4x1': [4, 7000], '5x1': [5, 9000], '10x3': [10, 57000], '100x1': [100, 199000], '4x12': [4, 78750], '10x12': [10, 213750], '100x12': [100, 2238750] });
  assert.match((await order(ann, 101, 1)).body.error, /covers up to 100 people/);
  const site = (await s.call('GET', '/api/site')).body.plans[0];
  assert.deepEqual([site.price_month, site.price_year, site.base_people, site.extra_month, site.extra_year], [7000, 78750, 4, 2000, 22500]);
});

test('without the seller’s details there is no invoice, only the order as before', async () => {
  const o = (await order(ann, 4, 1)).body;
  assert.deepEqual([o.seller, o.invoice_number, o.total], [null, null, 7000]);
  assert.match((await mails('ann@acme.com')).at(-1).subject, /^EA Meet order EAM-/);
});

test('ordering gives a pro forma from the owner’s company, with VAT, and tells how to pay', async () => {
  assert.equal((await con('seller', { seller: SELLER, vatRate: 19.25 }, ann)).status, 403, 'only the platform owner');
  assert.equal((await con('seller', { seller: SELLER, vatRate: 80 })).status, 400);
  assert.equal((await con('seller', { seller: SELLER, vatRate: 19.25 })).status, 200);
  assert.equal((await s.call('GET', '/api/site')).body.vat_rate, 19.25);
  const o = (await order(ann, 5, 1, { billing: { name: 'Acme SARL', niu: 'P9', address: 'Bonanjo', other: 'no' } })).body;
  assert.deepEqual([o.amount, o.vat, o.total, o.invoice_number, o.status], [9000, 1733, 10733, null, 'open']);
  assert.deepEqual([o.seller.name, o.seller.evil, o.buyer], ['Elite Advisors SARL', undefined, { name: 'Acme SARL', niu: 'P9', address: 'Bonanjo', country: 'Cameroon' }]);
  const m = (await mails('ann@acme.com')).at(-1);
  assert.match(m.subject, /^EA Meet pro forma invoice EAM-\d+: FCFA 10,733$/);
  assert.match(m.text, /MTN Mobile Money: 677 00 00 00, in the name of ELITE ADVISORS/);
  assert.ok(m.text.includes(`https://app.meet.test/#/invoice/${o.id}`));
  // Corrected details show on the open pro forma.
  await s.rpc(ann.token, 'set_billing_details', { ws: ann.ws, details: { name: 'Acme SA' } });
  assert.equal((await view(ann)).orders[0].buyer.name, 'Acme SA');
});

test('a reference tells the owner but activates nothing; the owner’s yes does, with a numbered invoice', async () => {
  const o = (await view(ann)).orders[0];
  assert.equal((await say(bob, o.id, 'MP261226.0912.A1')).status, 400, 'not another company’s order');
  assert.match((await say(ann, o.id, 'hi')).body.error, /exactly as it is/);
  assert.equal((await say(ann, o.id, ' mp261226.0912.a1 ', '677 11 22 33')).body.client_reference, 'MP261226.0912.A1');
  const m = (await mails('billing@house.com')).at(-1);
  assert.match(m.subject, /^Check a payment: FCFA 10,733 from Acme Ltd$/);
  assert.match(m.text, /MP261226\. 0912\. A1, paid from 677 11 22 33/);
  assert.ok(m.text.includes('https://console.meet.test'));
  assert.equal((await view(ann)).state, 'trial', 'typing a reference is not paying');
  // While it is checked: no new order, no cancelling, no pausing.
  assert.match((await order(ann, 8, 1)).body.error, /checking your last payment/);
  await assert.rejects(s.rpc(ann.token, 'cancel_order', { ws: ann.ws, order_id: o.id }), /checking your payment/);
  await s.app.db.q("update public.companies set trial_ends_at = now() - interval '60 days' where id = $1", [ann.co]);
  await con('rule', { on: true, days: 0 });
  await s.app.db.q('update public.companies set grace_until = null');
  assert.equal(await s.app.clients.checkPayments(), 0);
  await con('rule', { on: false, days: 7 });
  // Somebody else can't use the same reference.
  const b = (await order(bob, 4, 1)).body;
  assert.match((await say(bob, b.id, 'MP261226.0912.A1')).body.error, /already used/);

  assert.equal((await con('notfound', { orderId: o.id }, ann)).status, 403);
  assert.equal((await con('notfound', { orderId: o.id })).status, 200);
  assert.match((await mails('ann@acme.com')).at(-1).subject, /can’t find your payment/);
  assert.equal((await say(ann, o.id, 'MP261226.0912.A2')).status, 200);
  const paid = (await con('paid', { orderId: o.id })).body.order;
  const year = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Douala' }).slice(0, 4);
  assert.deepEqual([paid.status, paid.reference, paid.invoice_number], ['paid', 'MP261226.0912.A2', `EA-${year}-0001`]);
  assert.equal((await view(ann)).state, 'active');
  assert.match((await mails('ann@acme.com')).at(-1).subject, new RegExp(`invoice EA-${year}-0001`));

  // Two payments at the same moment get two numbers, and no number is lost.
  await say(bob, b.id, 'OM-55501');
  const cam = await company('cam@cob.com', 'Cob');
  const c = (await order(cam, 4, 1)).body;
  const both = await Promise.all([con('paid', { orderId: b.id }), con('paid', { orderId: c.id })]);
  assert.deepEqual(both.map((r) => r.body.order.invoice_number).sort(), [`EA-${year}-0002`, `EA-${year}-0003`]);
  // A final invoice never changes.
  await s.rpc(ann.token, 'set_billing_details', { ws: ann.ws, details: { name: 'Changed' } });
  await con('seller', { seller: { ...SELLER, address: 'Moved' }, vatRate: 0 });
  const old = (await view(ann)).orders.find((x) => x.id === o.id);
  assert.deepEqual([old.buyer.name, old.seller.address, old.vat], ['Acme SA', 'Rue 1, Douala', 1733]);
});

test('more people in the middle of a plan: the time that is left counts at the new price', async () => {
  const until = async () => (new Date((await view(ann)).paid_until) - Date.now()) / DAY;
  await s.app.db.q("update public.companies set paid_until = now() + interval '30 days' where id = $1", [ann.co]); // 5 people: 9,000 a month
  const o = (await order(ann, 8, 1)).body; // 8 people: 15,000 a month
  await con('paid', { orderId: o.id });
  const month = (await s.app.db.one("select extract(epoch from now() + interval '1 month' - now()) / 86400 as d")).d;
  assert.ok(Math.abs((await until()) - (30 * 9 / 15 + Number(month))) < 0.1, `${await until()} days`);
  assert.equal((await view(ann)).people_limit, 8);
  // The same number again: simply longer.
  const before = await until();
  await con('paid', { orderId: (await order(ann, 8, 1)).body.id });
  assert.ok((await until()) - before > 27.9);
});

test('a payment agreed by phone: the amount received has the VAT in it', async () => {
  await con('seller', { seller: SELLER, vatRate: 19.25 });
  const r = (await con('payment', { id: bob.co, plan: 'company', people: 5, months: 1, amount: 10733, reference: 'CASH 1' })).body.order;
  assert.deepEqual([r.amount, r.vat, r.total, r.status], [9000, 1733, 10733, 'paid']);
});
