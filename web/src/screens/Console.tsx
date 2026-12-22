import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { backend } from '../lib/backend';
import { useAuth } from '../lib/auth';
import { LANE_NAMES, type ConsoleStatus, type LaneStatus, type Release } from '../lib/console';
import { Icon } from '../ui/Icon';

/**
 * NEW SCREEN: the platform console (owner only), like Odoo.sh. Shows Development, Staging and
 * Production, what is waiting to move up, a Promote button for each step, and the release history
 * with Roll back. Opened from Settings -> Workspace, or at #/console.
 */

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const short = (sha: string | null) => (sha ? sha.slice(0, 7) : '—');

export function ConsolePage() {
  const { me, session } = useAuth();
  const [data, setData] = useState<ConsoleStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [promoting, setPromoting] = useState<LaneStatus | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData((await backend.platformConsole('status')) as ConsoleStatus);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  const allowed = !!me?.owner;
  useEffect(() => {
    if (allowed) void load();
  }, [allowed, load]);

  if (session && me === null) return <div className="boot" role="status">Loading…</div>;
  if (!allowed) {
    return (
      <div className="con">
        <div className="con-in">
          <h1>Platform console</h1>
          <p>Only the platform owner can open the console.</p>
          <Link className="btn btn-ghost btn-sm" to="/">Back to EA Meet</Link>
        </div>
      </div>
    );
  }

  const repoUrl = data && data.repo.includes('/') && !data.repo.startsWith('demo/') ? `https://github.com/${data.repo}` : null;

  return (
    <div className="con">
      <div className="con-in">
        <header className="con-head">
          <div>
            <Link to="/" className="con-back"><Icon name="home" size={15} />Back to EA Meet</Link>
            <h1>Platform console</h1>
            <p className="con-sub">Code moves from Development to Staging to Production. Every move is kept in the release history below.</p>
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => void load()} disabled={loading}>{loading ? 'Refreshing…' : 'Refresh'}</button>
        </header>

        {notice ? <div className="con-note ok" role="status">{notice}</div> : null}
        {error ? <div className="con-note bad" role="alert">{error}</div> : null}
        {data && !data.tokenSet ? (
          <div className="con-note warn">Promote and Roll back are off until the GITHUB_TOKEN secret is added in Supabase (see docs/CONSOLE.md). You can still see the lanes and history.</div>
        ) : null}

        {!data && !error ? <div className="con-note">Loading the lanes…</div> : null}

        {data ? (
          <>
            <section className="con-lanes" aria-label="Environments">
              {data.lanes.map((l) => (
                <LaneCard key={l.lane} lane={l} repoUrl={repoUrl} canPromote={data.tokenSet} onPromote={() => { setNotice(null); setPromoting(l); }} />
              ))}
            </section>

            {promoting ? (
              <PromotePanel
                lane={promoting}
                onCancel={() => setPromoting(null)}
                onDone={(msg) => { setPromoting(null); setNotice(msg); void load(); }}
              />
            ) : null}

            <History releases={data.releases} repoUrl={repoUrl} canAct={data.tokenSet} onChanged={(msg) => { setNotice(msg); void load(); }} />
          </>
        ) : null}
      </div>
    </div>
  );
}

function LaneCard({ lane, repoUrl, canPromote, onPromote }: { lane: LaneStatus; repoUrl: string | null; canPromote: boolean; onPromote(): void }) {
  const w = lane.waiting;
  return (
    <article className={`con-lane lane-${lane.lane}`}>
      <div className="con-lane-h">
        <h2>{lane.name}</h2>
        <span className="con-badge">{lane.lane === 'main' ? 'Live' : lane.head ? 'Branch ' + lane.lane : 'Not started yet'}</span>
      </div>
      {lane.head ? (
        <div className="con-head-commit">
          <b>{lane.head.title}</b>
          <small>{short(lane.head.sha)} · {when(lane.head.date)}</small>
        </div>
      ) : (
        <p className="con-muted">Starts as a copy of Production the first time you promote to it.</p>
      )}
      <div className="con-links">
        {lane.url ? <a href={lane.url} target="_blank" rel="noreferrer">Open site</a> : lane.lane === 'dev' ? <span className="con-muted">Preview links per change</span> : null}
        {repoUrl ? <a href={`${repoUrl}/commits/${lane.lane}`} target="_blank" rel="noreferrer">See code changes</a> : null}
      </div>
      {lane.promoteTo ? (
        <div className="con-wait">
          <span>{w ? (w.count ? `${w.count} change${w.count === 1 ? '' : 's'} not yet in ${LANE_NAMES[lane.promoteTo]}` : `Nothing new for ${LANE_NAMES[lane.promoteTo]}`) : '—'}</span>
          <button type="button" className="btn btn-primary btn-sm" disabled={!canPromote || !w?.count} onClick={onPromote}>
            {lane.promoteTo === 'main' ? 'Promote to Production' : 'Send to Staging'}
          </button>
        </div>
      ) : null}
    </article>
  );
}

function PromotePanel({ lane, onCancel, onDone }: { lane: LaneStatus; onCancel(): void; onDone(msg: string): void }) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const to = lane.promoteTo!;
  const w = lane.waiting!;
  const go = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = (await backend.platformConsole('promote', { from: lane.lane, note })) as { nothing?: boolean; release?: Release };
      onDone(r.nothing
        ? 'Nothing to move: the lanes were already the same.'
        : `Release ${r.release?.version ?? ''} is in ${LANE_NAMES[to]}.${to === 'main' ? ' Cloudflare rebuilds the live app in about 2 minutes.' : ''}`);
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <section className="con-promote" aria-label={`Move ${lane.name} to ${LANE_NAMES[to]}`}>
      <h2>Move {w.count} change{w.count === 1 ? '' : 's'} from {lane.name} to {LANE_NAMES[to]}</h2>
      <ol className="con-commits">
        {w.commits.map((c) => (
          <li key={c.sha}><code>{short(c.sha)}</code><span>{c.title}</span><small>{when(c.date)}</small></li>
        ))}
      </ol>
      {w.dbChanges.length ? (
        <div className="con-note warn">
          <b>Database change{w.dbChanges.length === 1 ? '' : 's'}.</b> After this move, run {w.dbChanges.length === 1 ? 'this file' : 'these files, in order,'} in the Supabase SQL Editor:
          <ul>{w.dbChanges.map((f) => <li key={f}><code>{f.split('/').pop()}</code></li>)}</ul>
          Until the Vultr server is set up, Staging and Production share one database, so run it once, when you are ready for both.
        </div>
      ) : null}
      {w.functionChanges.length ? (
        <div className="con-note warn"><b>Server functions changed:</b> {w.functionChanges.join(', ')}. Redeploy {w.functionChanges.length === 1 ? 'it' : 'them'} in Supabase (Edge Functions) after this move.</div>
      ) : null}
      {to === 'main' ? <p className="con-muted">Production is what clients use. Cloudflare rebuilds the live app and #ea-meet-updates gets a post. If something goes wrong, use Roll back in the history.</p> : null}
      <label className="con-label">Note for the history (optional)
        <input className="con-input" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Tested calls and files on staging" />
      </label>
      {err ? <div className="con-note bad" role="alert">{err}</div> : null}
      <div className="con-actions">
        <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel} disabled={busy}>Cancel</button>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => void go()} disabled={busy}>
          {busy ? 'Moving…' : to === 'main' ? 'Promote to Production' : 'Send to Staging'}
        </button>
      </div>
    </section>
  );
}

function History({ releases, repoUrl, canAct, onChanged }: { releases: Release[]; repoUrl: string | null; canAct: boolean; onChanged(msg: string): void }) {
  const [open, setOpen] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const rollback = async (r: Release) => {
    setBusy(true);
    setErr(null);
    try {
      await backend.platformConsole('rollback', { releaseId: r.id });
      setConfirm(null);
      onChanged(`${LANE_NAMES[r.to_lane]} is back to how it was before release ${r.version}.`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="con-hist" aria-label="Release history">
      <h2>Release history</h2>
      {err ? <div className="con-note bad" role="alert">{err}</div> : null}
      {!releases.length ? <p className="con-muted">No releases yet. The first Send to Staging will show here.</p> : (
        <div className="con-table-wrap">
          <table className="con-table">
            <thead><tr><th>When</th><th>Version</th><th>Moved</th><th>By</th><th>What changed</th><th>Result</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {releases.map((r) => (
                <tr key={r.id}>
                  <td>{when(r.created_at)}</td>
                  <td><b>{r.version}</b></td>
                  <td>{r.kind === 'rollback' ? `${LANE_NAMES[r.to_lane]} rolled back` : `${LANE_NAMES[r.from_lane]} → ${LANE_NAMES[r.to_lane]}`}</td>
                  <td>{r.by_name ?? '—'}</td>
                  <td>
                    {r.commits.length ? (
                      <button type="button" className="con-linkbtn" aria-expanded={open === r.id} onClick={() => setOpen(open === r.id ? null : r.id)}>
                        {r.commits.length} change{r.commits.length === 1 ? '' : 's'}{r.db_changes.length ? ' · database' : ''}
                      </button>
                    ) : <span className="con-muted">{r.note ?? '—'}</span>}
                    {open === r.id ? (
                      <ul className="con-mini">
                        {r.commits.map((c) => <li key={c.sha}>{repoUrl ? <a href={`${repoUrl}/commit/${c.sha}`} target="_blank" rel="noreferrer">{short(c.sha)}</a> : short(c.sha)} {c.title}</li>)}
                        {r.db_changes.map((f) => <li key={f}>Database: <code>{f.split('/').pop()}</code></li>)}
                        {r.note && r.kind === 'promote' ? <li>Note: {r.note}</li> : null}
                      </ul>
                    ) : null}
                  </td>
                  <td className={`con-res ${r.status}`}>{r.status === 'done' ? 'Done' : r.status === 'failed' ? `Failed${r.error ? `: ${r.error}` : ''}` : 'Rolled back'}</td>
                  <td>
                    {canAct && r.kind === 'promote' && r.status === 'done' && r.to_lane !== 'dev' ? (
                      confirm === r.id ? (
                        <span className="con-confirm">
                          <button type="button" className="btn btn-dark btn-sm" disabled={busy} onClick={() => void rollback(r)}>{busy ? 'Rolling back…' : 'Yes, roll back'}</button>
                          <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => setConfirm(null)}>Keep</button>
                        </span>
                      ) : (
                        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConfirm(r.id)}>Roll back</button>
                      )
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="con-muted">Roll back puts the code back exactly as it was before that release. Database changes from it stay in place.</p>
    </section>
  );
}
