// EA Meet "console" Edge Function (Deno, runs on Supabase): the platform console's server side.
//
// Like Odoo.sh, code moves through three lanes, each a branch of the GitHub repository:
//   Development = dev,  Staging = staging,  Production = main  (Cloudflare builds main as the live app).
//
//   POST { action: 'status' }                         -> the three lanes, the changes waiting, release history
//   POST { action: 'promote', from: 'dev' | 'staging' } -> merges dev into staging, or staging into main
//   POST { action: 'rollback', releaseId }            -> puts that lane back exactly as it was before the release
//
// Only the platform owner (profiles.role = 'admin') may call it. Every promote and rollback is written
// to public.releases (migration 14), which is the console's history.
//
// Secrets to set (Supabase -> Edge Functions -> Secrets), see docs/CONSOLE.md:
//   GITHUB_TOKEN    fine-grained GitHub token for this repository with "Contents: Read and write"
//   GITHUB_REPO     optional, default scottnjoh/EA-Business-Messaging-Tool
//   STAGING_URL     optional, the staging site's address (shown as a link in the console)
//   PRODUCTION_URL  optional, the live site's address
//   ALLOWED_ORIGINS (already set for the other functions)
// Turn "Enforce JWT verification" off for this function; it checks the caller itself.
import { createClient } from 'npm:@supabase/supabase-js@2';

const env = (k: string) => Deno.env.get(k) ?? '';
const SUPABASE_URL = env('SUPABASE_URL');
const firstKey = (json: string) => {
  try {
    return Object.values(JSON.parse(json) as Record<string, string>)[0] ?? '';
  } catch {
    return '';
  }
};
const SECRET_KEY = firstKey(env('SUPABASE_SECRET_KEYS')) || env('SUPABASE_SERVICE_ROLE_KEY');
const REPO = env('GITHUB_REPO') || 'scottnjoh/EA-Business-Messaging-Tool';
const TOKEN = env('GITHUB_TOKEN');

type Lane = 'dev' | 'staging' | 'main';
const LANES: Lane[] = ['dev', 'staging', 'main'];
const NAMES: Record<Lane, string> = { dev: 'Development', staging: 'Staging', main: 'Production' };
const NEXT: Partial<Record<Lane, Lane>> = { dev: 'staging', staging: 'main' };

function cors(origin: string | null) {
  const allowed = env('ALLOWED_ORIGINS').split(',').map((s) => s.trim()).filter(Boolean);
  return {
    'Access-Control-Allow-Origin': origin && allowed.includes(origin) ? origin : allowed[0] ?? '',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };
}

class GhError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function gh<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`https://api.github.com/repos/${REPO}${path}`, {
    ...init,
    headers: {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'ea-meet-console',
      ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {}),
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    },
  });
  if (res.status === 204) return null as T;
  const text = await res.text();
  if (!res.ok) {
    let msg = text.slice(0, 300);
    try {
      msg = (JSON.parse(text) as { message?: string }).message ?? msg;
    } catch { /* keep the text */ }
    throw new GhError(res.status, msg);
  }
  return JSON.parse(text) as T;
}

interface GhCommit {
  sha: string;
  commit: { message: string; author: { name: string; date: string } };
}

async function branchHead(lane: Lane) {
  try {
    const b = await gh<{ commit: GhCommit }>(`/branches/${lane}`);
    const c = b.commit;
    return { sha: c.sha, title: c.commit.message.split('\n')[0], author: c.commit.author.name, date: c.commit.author.date };
  } catch (e) {
    if (e instanceof GhError && e.status === 404) return null;
    throw e;
  }
}

/** The commits in `head` that `base` doesn't have yet, and the kinds of files they touch. */
async function waiting(base: string, head: string) {
  const cmp = await gh<{ ahead_by: number; commits: GhCommit[]; files?: { filename: string }[] }>(`/compare/${base}...${head}`);
  const files = (cmp.files ?? []).map((f) => f.filename);
  return {
    count: cmp.ahead_by,
    commits: cmp.commits
      .filter((c) => !/^Merge /.test(c.commit.message))
      .reverse()
      .slice(0, 60)
      .map((c) => ({ sha: c.sha, title: c.commit.message.split('\n')[0], author: c.commit.author.name, date: c.commit.author.date })),
    dbChanges: files.filter((f) => /^supabase\/migrations\/.+\.sql$/.test(f)),
    functionChanges: [...new Set(files.filter((f) => f.startsWith('supabase/functions/')).map((f) => f.split('/')[2]))],
    filesChanged: files.length,
  };
}

Deno.serve(async (req) => {
  const headers = { ...cors(req.headers.get('origin')), 'content-type': 'application/json' };
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers });
  if (req.method === 'OPTIONS') return new Response(null, { headers });
  if (req.method !== 'POST') return reply(405, { error: 'POST only' });

  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
  if (!token) return reply(401, { error: 'Sign in first.' });
  if (!SECRET_KEY) return reply(500, { error: 'The console function is missing its server key.' });
  const admin = createClient(SUPABASE_URL, SECRET_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: who, error: whoError } = await admin.auth.getUser(token);
  if (whoError || !who.user) return reply(401, { error: 'Sign in again, then try once more.' });
  const { data: prof } = await admin.from('profiles').select('role, full_name').eq('id', who.user.id).maybeSingle<{ role: string; full_name: string }>();
  if (prof?.role !== 'admin') return reply(403, { error: 'Only the platform owner can open the console.' });
  const byName = prof.full_name || who.user.email || 'Owner';

  let body: { action?: string; from?: string; releaseId?: string; note?: string } = {};
  try {
    body = await req.json();
  } catch {
    return reply(400, { error: 'Bad request' });
  }

  const history = async () => {
    const { data, error } = await admin.from('releases').select('*').order('created_at', { ascending: false }).limit(100);
    if (error) throw new Error(`Release history is missing: run migration 14 (${error.message}).`);
    return data;
  };

  try {
    if (body.action === 'status') {
      const heads = await Promise.all(LANES.map(branchHead));
      const lanes = await Promise.all(LANES.map(async (lane, i) => {
        const next = NEXT[lane];
        // Staging doesn't exist until the first promote: compare development with production then.
        const target: Lane | undefined = next === 'staging' && !heads[1] ? 'main' : next;
        return {
          lane,
          name: NAMES[lane],
          head: heads[i],
          url: lane === 'main' ? env('PRODUCTION_URL') || null : lane === 'staging' ? env('STAGING_URL') || null : null,
          promoteTo: next ?? null,
          waiting: target && heads[i] ? await waiting(target, lane) : null,
        };
      }));
      return reply(200, { repo: REPO, tokenSet: !!TOKEN, lanes, releases: await history() });
    }

    if (!TOKEN) return reply(400, { error: 'Add the GITHUB_TOKEN secret first (docs/CONSOLE.md).' });

    if (body.action === 'promote') {
      const from = body.from as Lane;
      const to = NEXT[from];
      if (!to) return reply(400, { error: 'Only Development to Staging, or Staging to Production.' });
      let before = await branchHead(to);
      if (!before) {
        // First promote to staging: start the staging branch from production.
        const main = await branchHead('main');
        if (!main) return reply(500, { error: 'The main branch is missing.' });
        await gh('/git/refs', { method: 'POST', body: JSON.stringify({ ref: `refs/heads/${to}`, sha: main.sha }) });
        before = main;
      }
      const w = await waiting(to, from);
      if (!w.count) return reply(200, { ok: true, nothing: true });
      // Version: date plus a running number for that day, e.g. 2026.12.22.1
      const day = new Date().toISOString().slice(0, 10).replaceAll('-', '.');
      const { count } = await admin.from('releases').select('id', { count: 'exact', head: true }).like('version', `${day}.%`);
      const version = `${day}.${(count ?? 0) + 1}`;
      const note = String(body.note ?? '').trim().slice(0, 500);
      let after: string | null = null;
      let status = 'done';
      let error: string | null = null;
      try {
        const merged = await gh<{ sha: string } | null>('/merges', {
          method: 'POST',
          body: JSON.stringify({ base: to, head: from, commit_message: `Merge ${NAMES[from]} into ${NAMES[to]}: release ${version}` }),
        });
        after = merged?.sha ?? before.sha;
      } catch (e) {
        status = 'failed';
        error = e instanceof GhError && e.status === 409
          ? 'The two lanes changed the same lines (a merge conflict). A developer has to join them by hand.'
          : (e as Error).message;
      }
      const { data: rel, error: insErr } = await admin.from('releases').insert({
        version, kind: 'promote', from_lane: from, to_lane: to, before_sha: before.sha, after_sha: after,
        commits: w.commits, db_changes: w.dbChanges, function_changes: w.functionChanges,
        by_user: who.user.id, by_name: byName, status, error, note: note || null,
      }).select().single();
      if (insErr) console.error('console: could not record release', insErr.message);
      if (status !== 'done') return reply(409, { error, release: rel });
      return reply(200, { ok: true, release: rel });
    }

    if (body.action === 'rollback') {
      const { data: rel } = await admin.from('releases').select('*').eq('id', String(body.releaseId ?? '')).maybeSingle();
      if (!rel || rel.kind !== 'promote' || rel.status !== 'done') return reply(400, { error: 'Pick a release that went through.' });
      const lane = rel.to_lane as Lane;
      const now = await branchHead(lane);
      if (!now) return reply(500, { error: 'That lane is missing.' });
      // A new commit on top whose files are exactly those from before the release (history is kept).
      const old = await gh<{ tree: { sha: string } }>(`/git/commits/${rel.before_sha}`);
      const made = await gh<{ sha: string }>('/git/commits', {
        method: 'POST',
        body: JSON.stringify({ message: `Roll back ${NAMES[lane]} to before release ${rel.version}`, tree: old.tree.sha, parents: [now.sha] }),
      });
      await gh(`/git/refs/heads/${lane}`, { method: 'PATCH', body: JSON.stringify({ sha: made.sha, force: false }) });
      await admin.from('releases').update({ status: 'rolled_back' }).eq('id', rel.id);
      const { data: back } = await admin.from('releases').insert({
        version: rel.version, kind: 'rollback', from_lane: lane, to_lane: lane, before_sha: now.sha, after_sha: made.sha,
        commits: [], db_changes: [], function_changes: [], by_user: who.user.id, by_name: byName, status: 'done',
        note: `Undid release ${rel.version}. Database changes from it stay in place.`,
      }).select().single();
      return reply(200, { ok: true, release: back });
    }

    return reply(400, { error: 'Unknown action' });
  } catch (e) {
    console.error('console:', (e as Error).message);
    const gh401 = e instanceof GhError && (e.status === 401 || e.status === 403);
    return reply(502, { error: gh401 ? 'GitHub refused the token. Check GITHUB_TOKEN (docs/CONSOLE.md).' : (e as Error).message });
  }
});
