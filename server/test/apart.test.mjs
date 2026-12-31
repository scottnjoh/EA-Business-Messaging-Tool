// Nothing of one client company reaches another. Unlike companies.test.mjs, which tries the
// usual actions, this goes through EVERY table and EVERY action the app can call, so that a
// new one that forgets its rules is caught here.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, stopCluster } from './helpers.mjs';

const SECRET = 'zebra-9137';
let s, owner, a, a2, b, ids, chat, dm, file, msg;

const company = async (email, name) => {
  const p = await s.person(email, `Person of ${name}`);
  p.ws = await s.rpc(p.token, 'create_company', { company_name: name, country: 'Cameroon', size: '1-10', plan: 'company' });
  return p;
};
/** Everything that belongs to company A, as one text, read as the server itself. */
const stateOfA = async () => JSON.stringify(await Promise.all([
  s.app.db.q('select * from public.messages where conversation_id = any($1::uuid[]) order by id', [`{${chat},${dm}}`]),
  s.app.db.q('select * from public.conversations where id = any($1::uuid[]) order by id', [`{${chat},${dm}}`]),
  s.app.db.q('select conversation_id, user_id, role from public.conversation_members where conversation_id = any($1::uuid[]) order by 1, 2', [`{${chat},${dm}}`]),
  s.app.db.q('select * from public.workspace_members where workspace_id = $1 order by user_id', [a.ws]),
  s.app.db.q('select * from public.files where conversation_id = $1 order by id', [chat]),
  s.app.db.q('select * from public.meetings where conversation_id = $1 order by id', [chat]),
  s.app.db.q('select * from public.workspaces where id = $1', [a.ws]),
  s.app.db.q('select * from public.companies where id = $1', [ids.company]),
  s.app.db.q('select id, full_name, title, role from public.profiles where id = any($1::uuid[]) order by id', [`{${a.id},${a2.id}}`]),
].map(async (q) => (await q).rows)));

before(async () => {
  s = await startServer();
  owner = await s.person('owner@house.com', 'Olive Owner');
  a = await company('ann@acme.com', `Acme ${SECRET}`);
  b = await company('bob@globex.com', 'Globex');
  a2 = await s.person('amy@acme.com', `Amy ${SECRET}`);
  await s.app.db.q("insert into public.workspace_members (workspace_id, user_id, role) values ($1, $2, 'member') on conflict do nothing", [a.ws, a2.id]);
  chat = await s.rpc(a.token, 'create_channel', { ws: a.ws, channel_name: `plans-${SECRET}`, is_private: false, description: SECRET });
  msg = await s.rpc(a.token, 'post_message', { conv: chat, body: `The price is ${SECRET}` });
  msg = msg.id ?? msg;
  dm = await s.rpc(a.token, 'open_dm', { ws: a.ws, other: a2.id });
  await s.rpc(a.token, 'post_message', { conv: dm, body: `Private ${SECRET}` });
  file = await s.rpc(a.token, 'begin_upload', { conv: chat, file_name: `${SECRET}.txt`, file_mime: 'text/plain', file_size: SECRET.length });
  assert.equal((await s.call('PUT', `/api/files/${file}/content`, { token: a.token, raw: SECRET })).status < 300, true);
  await s.rpc(a.token, 'finish_upload', { fid: file });
  await s.rpc(a.token, 'send_message', { conv: chat, body: `See ${SECRET}`, file_ids: [file] });
  ids = { company: (await s.app.db.one('select company_id as id from public.workspaces where id = $1', [a.ws])).id };
});
after(async () => { await s.stop(); stopCluster(); });

test('company A has something to find', async () => {
  assert.match(await stateOfA(), new RegExp(SECRET));
  assert.match(JSON.stringify(await s.rpc(a.token, 'list_messages', { conv: chat })), new RegExp(SECRET));
  assert.match(JSON.stringify(await s.rpc(a.token, 'list_files', { ws: a.ws })), new RegExp(SECRET));
});

test('every table: the rules are switched on, and B (or the platform owner) reads nothing of A', async () => {
  const { rows } = await s.app.db.q(`select c.relname as t, c.relrowsecurity as rules, has_table_privilege('ea_user', c.oid, 'select') as readable
    from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm') order by 1`);
  assert.ok(rows.length > 10);
  assert.deepEqual(rows.filter((r) => !r.rules).map((r) => r.t), [], 'tables without row level security');
  const seen = [];
  let own = 0;
  for (const { t } of rows) {
    own += (await s.app.db.asUser(a.id, (c) => c.query(`select to_jsonb(x)::text as j from public.${t} x`)).then((r) => r.rows, () => [])).filter((r) => r.j.includes(SECRET)).length;
    for (const who of [b, owner]) {
      const got = await s.app.db.asUser(who.id, (c) => c.query(`select to_jsonb(x)::text as j from public.${t} x`)).then((r) => r.rows, () => []);
      for (const r of got) if ([SECRET, a.id, a.ws, chat, dm, file, a2.id].some((x) => r.j.includes(x))) seen.push(`${t} by ${who === b ? 'B' : 'the owner'}: ${r.j.slice(0, 120)}`);
    }
    // Nobody signed in at all.
    const none = await s.app.db.asUser('', (c) => c.query(`select to_jsonb(x)::text as j from public.${t} x`)).then((r) => r.rows, () => []);
    for (const r of none) if (r.j.includes(SECRET)) seen.push(`${t} by nobody`);
  }
  assert.ok(own >= 5, 'A reads its own rows the same way');
  assert.deepEqual(seen, []);
  // The server's own tables (passwords, sign-ins) are out of reach altogether.
  await assert.rejects(s.app.db.asUser(b.id, (c) => c.query('select * from app.users')), /permission denied/);
});

test('every action: called by B with A’s identifiers, it shows nothing and changes nothing', async () => {
  const { rows } = await s.app.db.q(`select p.proname as name, p.pronargdefaults as defaults,
      to_jsonb(coalesce(p.proargnames[1:p.pronargs], '{}')::text[]) as args,
      to_jsonb(array(select format_type(t, null) from unnest(p.proargtypes) with ordinality u(t, o) order by o)::text[]) as types
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prokind = 'f' and p.prorettype <> 'trigger'::regtype and has_function_privilege('ea_user', p.oid, 'execute') order by 1`);
  assert.ok(rows.length > 50, `only ${rows.length} actions found`);
  const before = await stateOfA();
  const uuids = { ws: a.ws, conv: chat, conversation: chat, member: a2.id, other: a.id, person: a2.id, user: a2.id, msg, message: msg, file, fid: file, co: ids.company };
  const value = (name, type, conv) => {
    if (type === 'uuid[]') return [a.id, a2.id];
    if (type === 'uuid') return /conv|chan|chat/.test(name) ? conv : uuids[name] ?? (/msg|message/.test(name) ? msg : /file/.test(name) ? file : /ws|work|beside/.test(name) ? a.ws : /member|user|person|other/.test(name) ? a2.id : conv);
    if (type.startsWith('timestamp')) return '2000-01-01T00:00:00Z';
    if (type === 'boolean') return true;
    if (/int|numeric|double/.test(type)) return 1;
    if (type === 'jsonb') return { full_name: 'x', name: 'x' };
    if (type.endsWith('[]')) return ['x'];
    if (/role/.test(name)) return 'admin';
    if (/key/.test(name)) return `${conv}/${file}`;
    if (/query|search|^q$/.test(name)) return SECRET.slice(0, 5);
    return 'zz-from-b';
  };
  const leaks = [];
  let answered = 0;
  for (const f of rows) {
    for (const conv of new Set([chat, dm])) {
      // Once with everything filled in, once with only what the action needs.
      for (const args of [f.args.length, f.args.length - f.defaults].map((k) => Object.fromEntries(f.args.slice(0, k).map((n, i) => [n, value(n, f.types[i], conv)])))) {
        const r = await s.call('POST', `/api/rpc/${f.name}`, { token: b.token, json: args });
        if (r.status === 200) answered += 1;
        const text = JSON.stringify(r.body) ?? '';
        if ([SECRET, a2.id].some((x) => text.includes(x) && !JSON.stringify(args).includes(x)) || text.includes(SECRET)) leaks.push(`${f.name}: ${text.slice(0, 160)}`);
        if (r.status >= 500) leaks.push(`${f.name} broke: ${text.slice(0, 160)}`);
      }
    }
  }
  assert.ok(answered > 20, 'the actions were really called');
  assert.deepEqual(leaks, []);
  assert.equal(await stateOfA(), before, 'something of company A changed');
});

test('files: B gets no link to a file of A, and a changed or old link is refused', async () => {
  const mine = await s.call('POST', `/api/files/${file}/url`, { token: a.token, json: {} });
  assert.equal(mine.status, 200);
  assert.equal((await s.call('POST', `/api/files/${file}/url`, { token: b.token, json: {} })).status, 404);
  assert.equal((await s.call('POST', `/api/files/${file}/url`, { token: owner.token, json: {} })).status, 404);
  assert.equal((await s.call('PUT', `/api/files/${file}/content`, { token: b.token, raw: 'x' })).status, 404);
  const link = new URL(mine.body.url);
  assert.equal((await s.call('GET', link.pathname + link.search)).body, SECRET);
  assert.equal((await s.call('GET', link.pathname + link.search.replace(/s=.{4}/, 's=AAAA'))).status, 403);
  assert.equal((await s.call('GET', link.pathname + link.search.replace(/e=\d+/, 'e=1'))).status, 403);
  assert.equal((await s.call('GET', link.pathname)).status, 403);
});
