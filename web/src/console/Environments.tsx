import { useCallback, useEffect, useState } from 'react';
import { LANE_NAMES, type ConsoleStatus, type Lane, type LaneStatus, type Release } from '../lib/console';
import type { Instance } from '../lib/consoleClients';
import { errText, plural } from '../lib/format';
import { Icon } from '../ui/Icon';
import { consoleApi } from './api';

/**
 * Development, Staging and Production: is each online version up, a button to open it, what is
 * waiting to move up, a Promote button for each step, and the release history with Roll back.
 */

const when = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const short = (sha: string | null) => (sha ? sha.slice(0, 7) : '—');

export function EnvironmentsPage({ instances, onRefresh }: { instances: Instance[] | null; onRefresh(): void }) {
  const [data, setData] = useState<ConsoleStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [promoting, setPromoting] = useState<LaneStatus | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setData((await consoleApi.call('status')) as ConsoleStatus);
    } catch (e) {
      setError(errText(e));
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const repoUrl = data && data.repo.includes('/') && !data.repo.startsWith('demo/') ? `https://github.com/${data.repo}` : null;
  const live = instances?.find((i) => i.lane === 'main');
  // Before the lanes are used, the live server may follow another branch: promoting then changes nothing there.
  const elsewhere = live?.up && live.branch && live.branch !== 'main' ? live.branch : null;

  return (
    <>
      <div className="con-title"><div><h1>Environments</h1><p className="con-sub">New versions move from Development to Staging to Production.</p></div></div>
      {notice ? <div className="con-note ok" role="status">{notice}</div> : null}
      {error ? <div className="con-note bad" role="alert">{error}</div> : null}
      {elsewhere ? <div className="con-note warn">The live site gets its updates straight from the branch <code>{elsewhere}</code>, not from Production here. Until that is changed on the server, “Promote to Production” does not change the live site.</div> : null}
      {data && !data.tokenSet ? <div className="con-note warn">Moving and rolling back versions is off until a GitHub key is added on the server (docs/CONSOLE.md). Everything else works.</div> : null}

      <section className="con-lanes" aria-label="Environments">
        {(['dev', 'staging', 'main'] as Lane[]).map((lane) => (
          <LaneCard key={lane} lane={data?.lanes.find((l) => l.lane === lane) ?? null} id={lane} online={instances?.find((i) => i.lane === lane) ?? null} repoUrl={repoUrl} canPromote={!!data?.tokenSet}
            onPromote={(l) => { setNotice(null); setPromoting(l); }} />
        ))}
      </section>

      {promoting ? (
        <PromotePanel lane={promoting} onCancel={() => setPromoting(null)} onDone={(msg) => { setPromoting(null); setNotice(msg); void load(); onRefresh(); }} />
      ) : null}
      {data ? <History releases={data.releases} repoUrl={repoUrl} canAct={data.tokenSet} onChanged={(msg) => { setNotice(msg); void load(); onRefresh(); }} /> : null}
    </>
  );
}

/** "Running", "Not answering" or "Not set up", with a dot. */
export function UpTag({ i }: { i: Instance | null }) {
  const [cls, text] = !i ? ['', 'Checking…'] : i.up === null ? ['', 'Not set up'] : i.up ? ['is-up', 'Running'] : ['is-down', 'Not answering'];
  return <span className={`con-up ${cls}`}>{text}</span>;
}

function LaneCard({ lane, id, online, repoUrl, canPromote, onPromote }: { lane: LaneStatus | null; id: Lane; online: Instance | null; repoUrl: string | null; canPromote: boolean; onPromote(l: LaneStatus): void }) {
  const w = lane?.waiting;
  const name = LANE_NAMES[id];
  return (
    <article className={`con-lane lane-${id}`}>
      <div className="con-lane-h"><h2>{name}</h2><UpTag i={online} /></div>
      <p className="con-muted">{id === 'main' ? 'What your clients use.' : id === 'staging' ? 'Where you try a new version before clients see it.' : 'Where new work lands first.'}</p>
      {online?.url ? (
        <>
          <a className={`btn ${id === 'dev' ? 'btn-ghost' : 'btn-dark'}`} href={online.url} target="_blank" rel="noreferrer">Open {name}<Icon name="external" size={15} /></a>
          <small className="con-muted">
            {online.up ? <>{plural(online.people ?? 0, 'person', 'people')} online, {plural(online.calls ?? 0, 'call')} now{online.commit ? <>. Version <code>{short(online.commit)}</code>{online.startedAt ? ` since ${when(online.startedAt)}` : ''}</> : null}</> : `${online.url.replace('https://', '')} did not answer just now.`}
          </small>
        </>
      ) : online ? (
        <div className="con-setup"><small className="con-muted">Set it up once on the server, with a web address of its own:</small><code>bash /opt/ea-meet/server/deploy/setup-instance.sh {id === 'dev' ? 'development' : id} ADDRESS</code></div>
      ) : null}
      {lane?.head ? (
        <div className="con-head-commit"><small>Newest change</small><b>{lane.head.title}</b><small>{short(lane.head.sha)}, {when(lane.head.date)}{repoUrl ? <> · <a href={`${repoUrl}/commits/${id}`} target="_blank" rel="noreferrer">All changes</a></> : null}</small></div>
      ) : lane ? <p className="con-muted">Starts as a copy of Production the first time you send something to it.</p> : null}
      {lane?.promoteTo ? (
        <div className="con-wait">
          <span>{w ? (w.count ? `${w.count} change${w.count === 1 ? '' : 's'} not yet in ${LANE_NAMES[lane.promoteTo]}` : `Nothing new for ${LANE_NAMES[lane.promoteTo]}`) : '—'}</span>
          <button type="button" className="btn btn-primary btn-sm" disabled={!canPromote || !w?.count} onClick={() => onPromote(lane)}>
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
      const r = (await consoleApi.call('promote', { from: lane.lane, note })) as { nothing?: boolean; release?: Release };
      onDone(r.nothing
        ? 'Nothing to move: the lanes were already the same.'
        : `Release ${r.release?.version ?? ''} is in ${LANE_NAMES[to]}.${to === 'dev' ? '' : ' The server there picks it up within about ten minutes if its automatic updates are on.'}`);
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
          <b>Database change{w.dbChanges.length === 1 ? '' : 's'}.</b> The server applies {w.dbChanges.length === 1 ? 'this file' : 'these files, in order,'} by itself the next time it is updated:
          <ul>{w.dbChanges.map((f) => <li key={f}><code>{f.split('/').pop()}</code></li>)}</ul>
          Make sure last night’s backup is there before you update (docs/BACKUPS.md).
        </div>
      ) : null}
      {w.functionChanges.length ? (
        <div className="con-note warn"><b>The server’s own code changed.</b> It takes effect when the server is updated (docs/SERVER-SETUP.md).</div>
      ) : null}
      {to === 'main' ? <p className="con-muted">Production is what clients use. It goes live when the server picks it up, and #ea-meet-updates gets a post. If something goes wrong, use Roll back in the history.</p> : null}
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
      await consoleApi.call('rollback', { releaseId: r.id });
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
