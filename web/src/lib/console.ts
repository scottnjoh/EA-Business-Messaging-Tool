/**
 * The platform console (like Odoo.sh): three lanes, each a branch of the GitHub repository.
 * Development = dev, Staging = staging, Production = main (Cloudflare builds main as the live app).
 * The real work happens in the "console" Edge Function; demo mode uses the fake data below.
 */

export type Lane = 'dev' | 'staging' | 'main';

export interface ConsoleCommit {
  sha: string;
  title: string;
  author: string;
  date: string;
}

export interface LaneStatus {
  lane: Lane;
  name: string;
  head: ConsoleCommit | null;
  url: string | null;
  promoteTo: Lane | null;
  waiting: {
    count: number;
    commits: ConsoleCommit[];
    dbChanges: string[];
    functionChanges: string[];
    filesChanged: number;
  } | null;
}

export interface Release {
  id: string;
  version: string;
  kind: 'promote' | 'rollback';
  from_lane: Lane;
  to_lane: Lane;
  before_sha: string | null;
  after_sha: string | null;
  commits: ConsoleCommit[];
  db_changes: string[];
  function_changes: string[];
  by_name: string | null;
  status: 'done' | 'failed' | 'rolled_back';
  error: string | null;
  note: string | null;
  created_at: string;
}

export interface ConsoleStatus {
  repo: string;
  tokenSet: boolean;
  lanes: LaneStatus[];
  releases: Release[];
}

export const LANE_NAMES: Record<Lane, string> = { dev: 'Development', staging: 'Staging', main: 'Production' };

// ---------- Demo mode ----------

const ago = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
const sha = () => Array.from({ length: 40 }, () => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join('');
const c = (title: string, h: number): ConsoleCommit => ({ sha: sha(), title, author: 'Claude', date: ago(h) });

const demo: { lanes: Record<Lane, ConsoleCommit[]>; releases: Release[] } = {
  lanes: {
    dev: [c('Company setup wizard', 2), c('Faster file previews on phones', 5)],
    staging: [c('Database: add companies and setup links', 26)],
    main: [c("Fix the app freezing when a device's clock is behind the server", 60)],
  },
  releases: [],
};
demo.releases.push({
  id: 'r1', version: '2026.12.20.1', kind: 'promote', from_lane: 'staging', to_lane: 'main', before_sha: sha(), after_sha: sha(),
  commits: [demo.lanes.main[0]], db_changes: [], function_changes: [], by_name: 'Owner', status: 'done', error: null, note: null, created_at: ago(60),
});

const ORDER: Lane[] = ['dev', 'staging', 'main'];
const NEXT: Partial<Record<Lane, Lane>> = { dev: 'staging', staging: 'main' };

function demoStatus(): ConsoleStatus {
  return {
    repo: 'demo/ea-meet',
    tokenSet: true,
    releases: [...demo.releases].sort((a, b) => b.created_at.localeCompare(a.created_at)),
    lanes: ORDER.map((lane) => {
      const own = demo.lanes[lane];
      const commits = NEXT[lane] ? own : [];
      return {
        lane,
        name: LANE_NAMES[lane],
        head: own[0] ?? demo.lanes.main[0],
        url: null,
        promoteTo: NEXT[lane] ?? null,
        waiting: NEXT[lane]
          ? { count: commits.length, commits, dbChanges: commits.some((x) => x.title.startsWith('Database')) ? ['supabase/migrations/20261223000015_companies.sql'] : [], functionChanges: [], filesChanged: commits.length * 3 }
          : null,
      };
    }),
  };
}

export async function demoConsole(action: 'status' | 'promote' | 'rollback', body: Record<string, unknown> = {}): Promise<unknown> {
  await new Promise((r) => setTimeout(r, 150));
  if (action === 'promote') {
    const from = body.from as Lane;
    const to = NEXT[from];
    if (!to) throw new Error('Only Development to Staging, or Staging to Production.');
    const moving = demo.lanes[from];
    if (!moving.length) return { ok: true, nothing: true };
    const day = new Date().toISOString().slice(0, 10).replaceAll('-', '.');
    const n = demo.releases.filter((r) => r.version.startsWith(day)).length + 1;
    const release: Release = {
      id: `r${demo.releases.length + 1}`, version: `${day}.${n}`, kind: 'promote', from_lane: from, to_lane: to, before_sha: sha(), after_sha: sha(),
      commits: moving, db_changes: moving.some((x) => x.title.startsWith('Database')) ? ['supabase/migrations/20261223000015_companies.sql'] : [],
      function_changes: [], by_name: 'You (demo)', status: 'done', error: null, note: (body.note as string) || null, created_at: new Date().toISOString(),
    };
    demo.lanes[to] = [...moving, ...demo.lanes[to]];
    demo.lanes[from] = [];
    demo.releases.push(release);
    return { ok: true, release };
  }
  if (action === 'rollback') {
    const rel = demo.releases.find((r) => r.id === body.releaseId);
    if (!rel || rel.kind !== 'promote' || rel.status !== 'done') throw new Error('Pick a release that went through.');
    rel.status = 'rolled_back';
    const back: Release = { ...rel, id: `r${demo.releases.length + 1}`, kind: 'rollback', from_lane: rel.to_lane, commits: [], db_changes: [], status: 'done', by_name: 'You (demo)', note: `Undid release ${rel.version}. Database changes from it stay in place.`, created_at: new Date().toISOString() };
    demo.releases.push(back);
    return { ok: true, release: back };
  }
  return demoStatus();
}
