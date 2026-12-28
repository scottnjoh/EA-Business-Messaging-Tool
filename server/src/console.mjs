// The platform console's server side.
//
// Code moves through three lanes, each a branch of the GitHub repository:
//   Development = dev,  Staging = staging,  Production = main.
//
//   { action: 'status' }                           -> the three lanes, the changes waiting, release history
//   { action: 'promote', from: 'dev' | 'staging' } -> merges dev into staging, or staging into main
//   { action: 'rollback', releaseId }              -> puts that lane back exactly as it was before the release
//
// Everything about clients (watching, bringing on board, activating, payments) is in clients.mjs.
//
// Only administrators (profiles.role = 'admin': the owner, and whom they add) may use it. Every promote and rollback
// is written to public.releases, which is the console's history. Settings: GITHUB_TOKEN
// (fine-grained, "Contents: Read and write" on this repository), GITHUB_REPO, STAGING_URL,
// PRODUCTION_URL. See docs/CONSOLE.md.
import { HttpError } from './http.mjs';

const LANES = ['dev', 'staging', 'main'];
const NAMES = { dev: 'Development', staging: 'Staging', main: 'Production' };
const NEXT = { dev: 'staging', staging: 'main' };

class GhError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function createConsole(db, cfg, fetchImpl = fetch, clients = null) {
  const { repo, githubToken: token } = cfg.console;

  async function gh(path, init = {}) {
    const res = await fetchImpl(`https://api.github.com/repos/${repo}${path}`, {
      ...init,
      headers: {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'ea-meet-console',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      },
    });
    if (res.status === 204) return null;
    const text = await res.text();
    if (!res.ok) {
      let m = text.slice(0, 300);
      try {
        m = JSON.parse(text).message ?? m;
      } catch { /* keep the text */ }
      throw new GhError(res.status, m);
    }
    return JSON.parse(text);
  }

  async function branchHead(lane) {
    try {
      const c = (await gh(`/branches/${lane}`)).commit;
      return { sha: c.sha, title: c.commit.message.split('\n')[0], author: c.commit.author.name, date: c.commit.author.date };
    } catch (e) {
      if (e instanceof GhError && e.status === 404) return null;
      throw e;
    }
  }

  /** The commits in `head` that `base` doesn't have yet, and the kinds of files they touch. */
  async function waiting(base, head) {
    const cmp = await gh(`/compare/${base}...${head}`);
    const files = (cmp.files ?? []).map((f) => f.filename);
    return {
      count: cmp.ahead_by,
      commits: cmp.commits
        .filter((c) => !/^Merge /.test(c.commit.message))
        .reverse()
        .slice(0, 60)
        .map((c) => ({ sha: c.sha, title: c.commit.message.split('\n')[0], author: c.commit.author.name, date: c.commit.author.date })),
      dbChanges: files.filter((f) => /^server\/db\/migrations\/.+\.sql$/.test(f)),
      functionChanges: files.some((f) => /^server\/(src\/|cli\.mjs)/.test(f)) ? ['server'] : [],
      filesChanged: files.length,
    };
  }

  const history = async () => (await db.q('select * from public.releases order by created_at desc limit 100')).rows;
  const record = async (r) =>
    db.one(
      `insert into public.releases (version, kind, from_lane, to_lane, before_sha, after_sha, commits, db_changes, function_changes, by_user, by_name, status, error, note)
       values ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::text[], $9::text[], $10, $11, $12, $13, $14) returning *`,
      [r.version, r.kind, r.from, r.to, r.before, r.after, JSON.stringify(r.commits), r.dbChanges, r.functionChanges, r.byUser, r.byName, r.status, r.error ?? null, r.note ?? null]);

  return async function handle(user, body) {
    const prof = await db.one('select app.administrator_state(id) as state, full_name from public.profiles where id = $1', [user.id]);
    if (prof?.state === 'two-step') throw new HttpError(403, 'Administrators need two-step sign-in. In EA Meet, open Settings, then Privacy and security, and turn it on. Then come back here.');
    if (prof?.state !== 'yes') throw new HttpError(403, 'Only administrators can open the console.');
    const act = clients && Object.hasOwn(clients.actions, String(body.action)) ? clients.actions[body.action] : null;
    if (act) return act(user, body);
    const byName = prof.full_name || user.email || 'Owner';
    try {
      if (body.action === 'status') {
        const heads = await Promise.all(LANES.map(branchHead));
        const lanes = await Promise.all(LANES.map(async (lane, i) => {
          const next = NEXT[lane];
          // Staging doesn't exist until the first promote: compare development with production then.
          const target = next === 'staging' && !heads[1] ? 'main' : next;
          return {
            lane,
            name: NAMES[lane],
            head: heads[i],
            url: lane === 'main' ? cfg.console.productionUrl || null : lane === 'staging' ? cfg.console.stagingUrl || null : cfg.console.developmentUrl || null,
            promoteTo: next ?? null,
            waiting: target && heads[i] ? await waiting(target, lane) : null,
          };
        }));
        return { repo, tokenSet: !!token, lanes, releases: await history() };
      }

      if (!token) throw new HttpError(400, 'Add GITHUB_TOKEN to the server’s settings first (docs/CONSOLE.md).');

      if (body.action === 'promote') {
        const from = body.from;
        const to = NEXT[from];
        if (!to) throw new HttpError(400, 'Only Development to Staging, or Staging to Production.');
        let before = await branchHead(to);
        if (!before) {
          // First promote to staging: start the staging branch from production.
          const main = await branchHead('main');
          if (!main) throw new HttpError(500, 'The main branch is missing.');
          await gh('/git/refs', { method: 'POST', body: JSON.stringify({ ref: `refs/heads/${to}`, sha: main.sha }) });
          before = main;
        }
        const w = await waiting(to, from);
        if (!w.count) return { ok: true, nothing: true };
        // Version: date plus a running number for that day, e.g. 2026.12.22.1
        const day = new Date().toISOString().slice(0, 10).replaceAll('-', '.');
        const { n } = await db.one('select count(*)::int as n from public.releases where version like $1', [`${day}.%`]);
        const version = `${day}.${n + 1}`;
        const note = String(body.note ?? '').trim().slice(0, 500);
        let after = null;
        let status = 'done';
        let error = null;
        try {
          const merged = await gh('/merges', {
            method: 'POST',
            body: JSON.stringify({ base: to, head: from, commit_message: `Merge ${NAMES[from]} into ${NAMES[to]}: release ${version}` }),
          });
          after = merged?.sha ?? before.sha;
        } catch (e) {
          status = 'failed';
          error = e instanceof GhError && e.status === 409
            ? 'The two lanes changed the same lines (a merge conflict). A developer has to join them by hand.'
            : e.message;
        }
        const release = await record({
          version, kind: 'promote', from, to, before: before.sha, after, commits: w.commits, dbChanges: w.dbChanges,
          functionChanges: w.functionChanges, byUser: user.id, byName, status, error, note: note || null,
        });
        if (status !== 'done') throw new HttpError(409, error, { release });
        return { ok: true, release };
      }

      if (body.action === 'rollback') {
        const rel = /^[0-9a-f-]{36}$/i.test(String(body.releaseId ?? '')) ? await db.one('select * from public.releases where id = $1', [body.releaseId]) : null;
        if (!rel || rel.kind !== 'promote' || rel.status !== 'done') throw new HttpError(400, 'Pick a release that went through.');
        const lane = rel.to_lane;
        const now = await branchHead(lane);
        if (!now) throw new HttpError(500, 'That lane is missing.');
        // A new commit on top whose files are exactly those from before the release (history is kept).
        const old = await gh(`/git/commits/${rel.before_sha}`);
        const made = await gh('/git/commits', {
          method: 'POST',
          body: JSON.stringify({ message: `Roll back ${NAMES[lane]} to before release ${rel.version}`, tree: old.tree.sha, parents: [now.sha] }),
        });
        await gh(`/git/refs/heads/${lane}`, { method: 'PATCH', body: JSON.stringify({ sha: made.sha, force: false }) });
        await db.q(`update public.releases set status = 'rolled_back' where id = $1`, [rel.id]);
        const release = await record({
          version: rel.version, kind: 'rollback', from: lane, to: lane, before: now.sha, after: made.sha, commits: [], dbChanges: [],
          functionChanges: [], byUser: user.id, byName, status: 'done', note: `Undid release ${rel.version}. Database changes from it stay in place.`,
        });
        return { ok: true, release };
      }
      throw new HttpError(400, 'Unknown action');
    } catch (e) {
      if (e instanceof HttpError) throw e;
      const refused = e instanceof GhError && (e.status === 401 || e.status === 403);
      throw new HttpError(502, !refused ? e.message : cfg.console.githubToken ? 'GitHub refused the key. Run setup-console.sh again with a new one (docs/CONSOLE.md).' : 'GitHub does not show the versions right now. It allows only a few looks an hour without a key. Everything else works.');
    }
  };
}
