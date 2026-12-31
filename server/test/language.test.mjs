import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, stopCluster } from './helpers.mjs';
import { templates } from '../src/mail.mjs';

let s, ann, ben, ws;
const FR = { 'Accept-Language': 'fr' };
const call = (path, o = {}) => fetch(s.base + path, { method: o.json ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...(o.token ? { Authorization: `Bearer ${o.token}` } : {}), ...o.headers }, body: o.json && JSON.stringify(o.json), signal: o.signal });
/** Opens the app's live connection for a moment, as every open app does. */
async function connect(token, headers) {
  const stop = new AbortController();
  assert.equal((await call('/api/events', { token, headers, signal: stop.signal })).status, 200);
  stop.abort();
}
const last = (to) => s.outbox().filter((m) => m.to === to).at(-1);
const langOf = async (id) => (await s.app.db.one('select lang from app.users where id = $1', [id])).lang;

before(async () => {
  s = await startServer();
  ann = await s.person('ann@x.com', 'Ann Admin');
  ben = await s.person('ben@x.com', 'Ben Low');
  ws = (await s.app.db.one('select id from public.workspaces limit 1')).id;
  await s.app.db.q('insert into public.workspace_members (workspace_id, user_id, role) values ($1, $2, \'admin\') on conflict do nothing', [ws, ann.id]);
});
after(async () => { await s.stop(); stopCluster(); });

const values = {
  signup: { code: '123456' },
  join: { link: 'https://x/l', workspace: 'Acme', inviter: 'Ann' },
  order: { order: { number: 'EA-1', currency: 'USD', amount: 1200.5, plan: 'Team', people: 1, months: 3 }, company: 'Acme', instructions: '', link: 'https://x/l' },
  paid: { order: { number: 'EA-1', currency: 'USD', amount: 1200.5, plan: 'Team', people: 5, paid_until: '2027-02-01' }, company: 'Acme', link: 'https://x/l' },
  toCheck: { order: { number: 'EA-1', currency: 'XAF', amount: 9000, total: 10733, plan: 'Company', people: 5, client_reference: 'MP123', client_paid_from: '677000000' }, company: 'Acme', link: 'https://x/l' },
  notFound: { order: { number: 'EA-1', currency: 'XAF', amount: 9000, plan: 'Company', people: 5 }, reference: 'MP123', company: 'Acme', link: 'https://x/l' },
  companyReady: { company: 'Acme', link: 'https://x/l' },
  ending: { company: 'Acme', endsAt: '2027-02-01', trial: true, link: 'https://x/l' },
  arrived: { company: 'Acme', person: 'Ann', email: 'ann@acme.com', country: 'Cameroun', size: '1-10', endsAt: '2027-02-01', link: 'https://x/l' },
  start: { company: 'Acme', link: 'https://x/l', stop: 'https://x/s' },
  guest: { company: 'Acme', link: 'https://x/l', stop: 'https://x/s' },
  after: { company: 'Acme', link: 'https://x/l', stop: 'https://x/s' },
  paused: { company: 'Acme', unpaid: true, link: 'https://x/l' },
  active: { company: 'Acme', link: 'https://x/l' },
  invite: { link: 'https://x/l', workspace: 'Acme', inviter: 'Ann' },
  administrator: { person: 'Ben', email: 'ben@acme.com', by: 'Ann', added: true, link: 'https://x/l' },
  administratorWelcome: { by: 'Ann Owner', link: 'https://console.x/#/setup' },
  changed: { link: 'https://x/l' },
  recovery: { link: 'https://x/l' },
  signin: { link: 'https://x/l', code: '123456' },
  problem: { person: 'Ben', email: 'ben@acme.com', company: 'Acme', topic: 'sound', words: 'Paul ne m’entend pas.', device: 'Android', details: 'line: 48 kbps', link: 'https://x/l' },
};

test('every email exists in both languages, with the same link, code and names', () => {
  assert.deepEqual(Object.keys(templates('fr')).sort(), Object.keys(templates('en')).sort());
  assert.deepEqual(Object.keys(values).sort(), Object.keys(templates('en')).sort());
  for (const [name, v] of Object.entries(values)) {
    const en = templates('en')[name](v);
    const fr = templates('fr')[name](v);
    assert.notEqual(en.subject, fr.subject, name);
    for (const part of [v.link, v.code, v.company, v.workspace, v.order?.number, name === 'order' || name === 'paid' ? v.order.plan : '', v.reference, v.order?.client_reference].filter(Boolean)) {
      assert.ok(en.text.includes(part) && fr.text.includes(part) && fr.html.includes(part), `${name}: ${part}`);
    }
    assert.doesNotMatch(`${en.text}${en.html}${fr.text}${fr.html}`, /undefined|NaN|\[object/, name);
    assert.match(fr.html, /<html lang="fr">/);
    assert.doesNotMatch(fr.text.replace('« Payment received »', ''), /\b(the|your|you|this|and)\b/i, name);
  }
  assert.match(templates('fr').paid(values.paid).text, /1\s200,50 USD .*\n.*5 personnes est valable jusqu’au 1er février 2027/u);
  assert.equal(templates(null), templates('en'));
  assert.equal(templates('de'), templates('en'));
});

test('emails someone asks for come in the language they are using', async () => {
  await call('/api/auth/recover', { json: { email: ann.email }, headers: FR });
  await s.app.idle();
  assert.equal(last(ann.email).subject, 'Réinitialisez votre mot de passe EA Meet');
  await call('/api/auth/email-link', { json: { email: ben.email }, headers: { 'Accept-Language': 'fr-CM,fr;q=0.9,en;q=0.8' } });
  await s.app.idle();
  assert.equal(last(ben.email).subject, 'Votre lien de connexion EA Meet');
});

test('the server remembers each person’s language, and writes new people in their inviter’s', async () => {
  assert.equal(await langOf(ann.id), null);
  await connect(ann.token, FR);
  assert.equal(await langOf(ann.id), 'fr');
  assert.equal((await s.call('POST', '/api/invite', { json: { email: 'new@x.com', workspaceId: ws }, token: ann.token })).status, 200);
  assert.match(last('new@x.com').subject, /^Vous êtes invité à rejoindre /);
  await connect(ann.token, { 'Accept-Language': 'en' });
  assert.equal(await langOf(ann.id), 'en');
});
