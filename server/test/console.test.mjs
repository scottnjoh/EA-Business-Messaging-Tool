import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { startServer, stopCluster } from './helpers.mjs';

// A stand-in for GitHub: three branches, and the few addresses the console uses.
const gh = { calls: [], heads: { dev: 'd'.repeat(40), main: 'a'.repeat(40) }, conflict: false };
const commit = (sha, message) => ({ sha, commit: { message, author: { name: 'Dev', date: '2026-12-20T10:00:00Z' } }, tree: { sha: `tree-${sha.slice(0, 4)}` } });
async function fakeGithub(url, init = {}) {
  const u = String(url);
  if (!u.startsWith('https://api.github.com/')) return fetch(url, init);
  const p = u.replace('https://api.github.com/repos/scottnjoh/EA-Business-Messaging-Tool', '');
  const body = init.body ? JSON.parse(init.body) : null;
  gh.calls.push({ method: init.method ?? 'GET', p, body, auth: init.headers?.Authorization });
  const json = (status, o) => new Response(JSON.stringify(o), { status });
  let m;
  if ((m = /^\/branches\/(\w+)$/.exec(p))) return gh.heads[m[1]] ? json(200, { commit: commit(gh.heads[m[1]], `Head of ${m[1]}`) }) : json(404, { message: 'Branch not found' });
  if (/^\/compare\//.test(p)) {
    return json(200, { ahead_by: 2, commits: [commit('1'.repeat(40), 'Add a thing'), commit('2'.repeat(40), 'Merge branch x')],
      files: [{ filename: 'server/db/migrations/0015_more.sql' }, { filename: 'server/src/app.mjs' }, { filename: 'web/src/App.tsx' }] });
  }
  if (p === '/git/refs' && init.method === 'POST') { gh.heads[body.ref.replace('refs/heads/', '')] = body.sha; return json(201, {}); }
  if (p === '/merges') {
    if (gh.conflict) return json(409, { message: 'Merge conflict' });
    gh.heads[body.base] = 'm'.repeat(40);
    return json(201, { sha: 'm'.repeat(40) });
  }
  if ((m = /^\/git\/commits\/(\w+)$/.exec(p))) return json(200, commit(m[1], 'old'));
  if (p === '/git/commits') return json(201, { sha: 'r'.repeat(40) });
  if ((m = /^\/git\/refs\/heads\/(\w+)$/.exec(p))) { gh.heads[m[1]] = body.sha; return json(200, {}); }
  return json(500, { message: `unexpected ${p}` });
}

let s, owner, member;
before(async () => {
  s = await startServer({ GITHUB_TOKEN: 'github_pat_test', STAGING_URL: 'https://staging.meet.test' }, { fetchImpl: fakeGithub });
  owner = await s.person('owner@x.com', 'Olive Owner');
  member = await s.person('member@x.com', 'Mel Member');
});
after(async () => { await s.stop(); stopCluster(); });
const con = (who, json) => s.call('POST', '/api/console', { token: who.token, json });

test('only the owner opens the console', async () => {
  assert.equal((await con(member, { action: 'status' })).status, 403);
  assert.equal((await s.call('POST', '/api/console', { json: { action: 'status' } })).status, 401);
});

test('status, promote, rollback, with history', async () => {
  const st = (await con(owner, { action: 'status' })).body;
  assert.deepEqual(st.lanes.map((l) => [l.lane, l.name, !!l.head, l.promoteTo]), [['dev', 'Development', true, 'staging'], ['staging', 'Staging', false, 'main'], ['main', 'Production', true, null]]);
  assert.equal(st.tokenSet, true);
  assert.deepEqual(st.lanes[0].waiting.dbChanges, ['server/db/migrations/0015_more.sql']);
  assert.deepEqual(st.lanes[0].waiting.functionChanges, ['server']);
  assert.deepEqual(st.lanes[0].waiting.commits.map((c) => c.title), ['Add a thing'], 'merge commits are left out');
  assert.equal(st.lanes[1].url, 'https://staging.meet.test');
  assert.ok(gh.calls.every((c) => c.auth === 'Bearer github_pat_test'));

  const pr = await con(owner, { action: 'promote', from: 'dev', note: 'First release' });
  assert.equal(pr.status, 200);
  const rel = pr.body.release;
  assert.match(rel.version, /^\d{4}\.\d\d\.\d\d\.1$/);
  assert.deepEqual([rel.kind, rel.from_lane, rel.to_lane, rel.status, rel.by_name, rel.note, rel.before_sha, rel.after_sha], ['promote', 'dev', 'staging', 'done', 'Olive Owner', 'First release', 'a'.repeat(40), 'm'.repeat(40)]);
  assert.equal(gh.heads.staging, 'm'.repeat(40), 'staging was started from production, then merged into');

  gh.conflict = true;
  const bad = await con(owner, { action: 'promote', from: 'staging' });
  assert.equal(bad.status, 409);
  assert.match(bad.body.error, /merge conflict/);
  assert.equal(bad.body.release.status, 'failed');
  gh.conflict = false;

  assert.equal((await con(owner, { action: 'promote', from: 'main' })).status, 400);
  assert.equal((await con(owner, { action: 'rollback', releaseId: crypto.randomUUID() })).status, 400);
  assert.equal((await con(owner, { action: 'rollback', releaseId: "x' or 1=1 --" })).status, 400);
  const back = await con(owner, { action: 'rollback', releaseId: rel.id });
  assert.equal(back.status, 200);
  assert.equal(back.body.release.kind, 'rollback');
  assert.equal(gh.heads.staging, 'r'.repeat(40));
  const made = gh.calls.find((c) => c.p === '/git/commits' && c.method === 'POST');
  assert.deepEqual(made.body.parents, ['m'.repeat(40)], 'a new commit on top: history is kept');
  assert.equal(made.body.tree, 'tree-aaaa', 'with the files exactly as before the release');

  const hist = (await con(owner, { action: 'status' })).body.releases;
  assert.deepEqual(hist.map((r) => [r.kind, r.status]), [['rollback', 'done'], ['promote', 'failed'], ['promote', 'rolled_back']]);
  // Members can't read the history straight from the database either.
  assert.equal((await s.app.db.asUser(member.id, (c) => c.query('select count(*)::int as n from public.releases'))).rows[0].n, 0);
});

test('LiveKit token (only when calls are set up to use LiveKit)', async () => {
  assert.equal((await s.call('POST', '/api/call-token', { token: owner.token, json: { callId: crypto.randomUUID() } })).status, 503);
  const k = await startServer({ LIVEKIT_URL: 'wss://lk.meet.test', LIVEKIT_API_KEY: 'APIkey', LIVEKIT_API_SECRET: 'lk-secret' });
  try {
    const a = await k.person('a@x.com', 'Ada A');
    const b = await k.person('b@x.com', 'Bo B');
    const c = await k.person('c@x.com', 'Cy C');
    const ws = (await k.rpc(a.token, 'list_workspaces'))[0].workspaces.id;
    await k.rpc(a.token, 'add_workspace_member', { ws, member_email: 'b@x.com' });
    const dm = await k.rpc(a.token, 'open_dm', { ws, other: b.id });
    const call = await k.rpc(a.token, 'start_call', { conv: dm });
    assert.equal((await k.call('POST', '/api/call-token', { token: c.token, json: { callId: call } })).status, 404, 'not a member: the call is invisible');
    const r = await k.call('POST', '/api/call-token', { token: b.token, json: { callId: call } });
    assert.equal(r.body.url, 'wss://lk.meet.test');
    const [h, p, sig] = r.body.token.split('.');
    assert.equal(sig, crypto.createHmac('sha256', 'lk-secret').update(`${h}.${p}`).digest('base64url'));
    const claims = JSON.parse(Buffer.from(p, 'base64url').toString());
    assert.deepEqual([claims.iss, claims.sub, claims.name, claims.video.room, claims.video.roomJoin], ['APIkey', b.id, 'Bo B', call, true]);
    assert.ok(claims.exp > Date.now() / 1000 + 7000);
  } finally {
    await k.stop();
  }
});
