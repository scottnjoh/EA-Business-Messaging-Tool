// One company must never see or change another company's things. Someone from a second company
// tries every action the server offers, each time with the first company's own ids.
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, stopCluster } from './helpers.mjs';

let s;
before(async () => { s = await startServer({ LIVEKIT_URL: 'wss://lk.test', LIVEKIT_API_KEY: 'k', LIVEKIT_API_SECRET: 'x'.repeat(32) }); });
after(async () => { await s.stop(); stopCluster(); });

const MARK = 'zebra-secret';
const TABLES = ['companies', 'workspaces', 'workspace_members', 'conversations', 'conversation_members', 'messages', 'files', 'reactions', 'calls', 'call_participants', 'call_notes', 'meetings', 'orders', 'profiles'];

async function company(name, email, mark) {
  const who = await s.person(email, `${mark} boss`);
  const ws = await s.rpc(who.token, 'create_company', { company_name: name, country: 'Cameroon', size: '1-10', plan: 'company' });
  return { who, ws, id: (await s.app.db.one('select company_id as id from public.workspaces where id = $1', [ws])).id };
}

/** Everything the first company has, as text, to see whether anything in it changed. */
async function picture(co) {
  const out = {};
  for (const t of TABLES) {
    const where = {
      companies: 'x.id = $1', workspaces: 'x.company_id = $1', orders: 'x.company_id = $1',
      workspace_members: 'x.workspace_id in (select id from public.workspaces where company_id = $1)',
      conversations: 'x.workspace_id in (select id from public.workspaces where company_id = $1)',
      profiles: 'x.id in (select user_id from public.workspace_members m join public.workspaces w on w.id = m.workspace_id where w.company_id = $1)',
      reactions: 'x.message_id in (select m.id from public.messages m join public.conversations c on c.id = m.conversation_id join public.workspaces w on w.id = c.workspace_id where w.company_id = $1)',
      call_participants: 'x.call_id in (select k.id from public.calls k join public.conversations c on c.id = k.conversation_id join public.workspaces w on w.id = c.workspace_id where w.company_id = $1)',
      call_notes: 'x.call_id in (select k.id from public.calls k join public.conversations c on c.id = k.conversation_id join public.workspaces w on w.id = c.workspace_id where w.company_id = $1)',
    }[t] ?? 'x.conversation_id in (select c.id from public.conversations c join public.workspaces w on w.id = c.workspace_id where w.company_id = $1)';
    out[t] = (await s.app.db.one(`select coalesce(jsonb_agg(to_jsonb(x) - 'last_seen_at' - 'updated_at' order by to_jsonb(x)::text), '[]')::text as r from public.${t} x where ${where}`, [co])).r;
  }
  return out;
}

test('someone from another company gets nothing and changes nothing, whatever they try', async () => {
  await s.person('house@ea.com', 'House'); // the first account belongs to EA Meet itself
  await s.app.db.q('update app.platform_settings set signup_open = true, trial_people = 25');
  const a = await company(`${MARK} Ltd`, 'boss@a.com', MARK);
  const b = await company('Other Ltd', 'boss@b.com', 'Other');
  const tom = await s.app.db.one('insert into app.users (email, full_name) values ($1, $2) returning id', ['tom@a.com', `${MARK} Tom`]);
  await s.app.db.q('insert into public.workspace_members (workspace_id, user_id) values ($1, $2)', [a.ws, tom.id]);

  const ta = a.who.token;
  const conv = await s.rpc(ta, 'create_group', { ws: a.ws, group_name: `${MARK} group`, is_private: true, member_ids: [tom.id], description: '', allow_calls: true, allow_screen_share: true, allow_files: true });
  const convId = conv.id ?? conv;
  const channel = await s.rpc(ta, 'create_channel', { ws: a.ws, channel_name: 'zebra-open', is_private: false, description: '' }); // open to all of company A
  const upId = await s.rpc(ta, 'begin_upload', { conv: convId, file_name: `${MARK}.txt`, file_mime: 'text/plain', file_size: 5 });
  assert.equal((await s.call('PUT', `/api/files/${upId}/content`, { token: ta, raw: 'hello' })).status, 200);
  await s.rpc(ta, 'finish_upload', { fid: upId });
  const msg = await s.rpc(ta, 'send_message', { conv: convId, body: `${MARK} message`, file_ids: [upId] });
  const mid = msg.id ?? msg;
  const call = await s.rpc(ta, 'start_call', { conv: convId });
  const callId = call.id ?? call;
  const note = await s.rpc(ta, 'save_call_note', { call: callId, note_id: null, note_body: `${MARK} note` });
  const meeting = await s.rpc(ta, 'schedule_meeting', { conv: convId, meeting_title: `${MARK} meeting`, meeting_agenda: '', starts: new Date(Date.now() + 86_400_000).toISOString(), duration: 30 });
  await s.app.db.q(`update public.plans set prices = '{"1": 2200}' where id = 'company'`);
  const order = await s.rpc(ta, 'place_order', { ws: a.ws, plan: 'company', people: 4, months: 1 });

  const nowhere = '00000000-0000-4000-8000-000000000000';
  const ids = {
    ws: a.ws, beside: a.ws, co: a.id, conv: convId, cid: convId, mid, parent: mid, fid: upId, call: callId, target_call: callId,
    m: meeting.id ?? meeting, target_meeting: meeting.id ?? meeting, note: note.id ?? note, note_id: note.id ?? note,
    other: tom.id, member: tom.id, order_id: order.id, guest: nowhere,
  };
  const texts = { member_email: 'boss@b.com', new_role: 'admin', plan: 'company', action: 'suspend', topic: `call:${callId}`, object_name: `${convId}/${upId}`, q: 'zebra', reaction: '👍', new_posting: 'admins', reference: 'x', paid_from: 'x', file_name: 'a.txt', file_mime: 'text/plain' };
  const valueFor = (name, type, target) => {
    if (type === 'uuid') return name === 'conv' ? target : ids[name] ?? nowhere;
    if (type === 'uuid[]') return name === 'file_ids' ? [upId] : name === 'call_ids' ? [callId] : name === 'user_ids' || name === 'member_ids' ? [b.who.id] : [nowhere];
    if (type === 'boolean') return true;
    if (type === 'integer' || type === 'bigint' || type === 'smallint') return 5;
    if (type === 'numeric') return 1;
    if (type === 'jsonb') return {};
    if (type.endsWith('[]')) return [new Date(Date.now() + 9e7).toISOString()];
    if (type.startsWith('timestamp')) return name === 'since' ? '2020-01-01T00:00:00Z' : new Date(Date.now() + 9e7).toISOString();
    return texts[name] ?? 'hello';
  };

  const fns = (await s.app.db.one(`select jsonb_agg(jsonb_build_object('name', p.proname, 'args', p.proargnames, 'types', (select jsonb_agg(t::regtype::text order by o) from unnest(p.proargtypes::oid[]) with ordinality x(t, o)))) as r
    from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and p.prorettype <> 'trigger'::regtype and p.proargmodes is null
      and (p.proargnames is not null or p.pronargs = 0) and has_function_privilege('ea_user', p.oid, 'execute')`)).r;
  assert.ok(fns.length > 70, `only ${fns.length} actions were found to try`);

  const start = await picture(a.id);
  const leaks = [];
  let tries = 0;
  for (const f of fns) {
    for (const target of (f.args ?? []).includes('conv') ? [convId, channel.id ?? channel] : [null]) {
      const args = Object.fromEntries((f.args ?? []).map((n, i) => [n, valueFor(n, f.types[i], target)]));
      const r = await s.call('POST', `/api/rpc/${f.name}`, { token: b.who.token, json: args, ip: `10.1.${tries++ % 250}.1` });
      const said = JSON.stringify(r.body);
      if (r.status >= 500) leaks.push(`${f.name}: the server failed (${said})`);
      if (/zebra/i.test(said) && f.name !== 'search_messages') leaks.push(`${f.name}: ${said.slice(0, 200)}`);
      else if (f.name === 'search_messages' && Array.isArray(r.body) && r.body.length) leaks.push(`${f.name}: found something`);
      const now = await picture(a.id);
      for (const t of TABLES) if (now[t] !== start[t]) { leaks.push(`${f.name}: changed ${t}`); start[t] = now[t]; }
    }
  }
  assert.deepEqual(leaks, []);

  // The addresses that are not database actions.
  const bad = async (method, path, json) => { const r = await s.call(method, path, { token: b.who.token, json, ip: '10.2.0.1' }); return [r.status, JSON.stringify(r.body)]; };
  const live = await s.live(b.who.token);
  for (const [method, path, json] of [
    ['POST', `/api/files/${upId}/url`, { inline: true }],
    ['PUT', `/api/files/${upId}/content`, undefined],
    ['GET', `/api/files/${upId}/content?e=9999999999&i=0&s=x`, undefined],
    ['POST', `/api/workspaces/${a.ws}/logo`, undefined],
    ['POST', '/api/invite', { workspaceId: a.ws, email: 'x@b.com' }],
    ['POST', '/api/realtime/call-join', { cid: live.cid, callId }],
    ['POST', '/api/realtime/call-signal', { cid: live.cid, callId, m: { x: 1 } }],
    ['POST', '/api/call-token', { callId }],
    ['POST', '/api/console', { action: 'overview' }],
    ['POST', '/api/console', { action: 'client', id: a.id }],
    ['POST', '/api/billing/order', { workspaceId: a.ws, plan: 'company', people: 4, months: 1 }],
    ['POST', '/api/billing/reference', { workspaceId: a.ws, orderId: ids.order_id, reference: 'x' }],
    ['POST', '/api/billing/paid', { orderId: ids.order_id, reference: 'x' }],
  ]) {
    const [status, said] = await bad(method, path, json);
    assert.ok(status >= 400 && status < 500, `${method} ${path} answered ${status} ${said}`);
    assert.doesNotMatch(said, /zebra/i, path);
  }
  // Nothing about company A reaches B live either, not even who is typing or online.
  await s.call('POST', '/api/realtime/typing', { token: ta, json: { conversationId: convId } });
  await s.rpc(ta, 'send_message', { conv: convId, body: `${MARK} again` });
  await new Promise((r) => setTimeout(r, 300));
  assert.doesNotMatch(JSON.stringify(live.events), /zebra/i);
  assert.ok(!JSON.stringify(live.events).includes(a.who.id) && !JSON.stringify(live.events).includes(tom.id));
  live.close();
});
