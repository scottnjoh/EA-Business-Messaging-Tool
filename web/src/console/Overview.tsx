import { attention, type ConsoleOverview, type Instance, type ServerState } from '../lib/consoleClients';
import { formatBytes } from '../lib/files';
import { plural } from '../lib/format';
import { Icon } from '../ui/Icon';
import { Activity } from './Charts';
import { UpTag } from './Environments';
import { Given } from './Plans';
import type { Go } from './Console';

/** The first page: what needs doing, how the business and the server are, and how much EA Meet is used. */
export function OverviewPage({ o, instances, go }: { o: ConsoleOverview; instances: Instance[] | null; go: Go }) {
  const clients = o.clients.filter((c) => !c.house);
  const list = attention(o, instances);
  const n = (f: (c: (typeof clients)[number]) => boolean) => clients.filter(f).length;
  const sum = (f: (c: (typeof clients)[number]) => number) => clients.reduce((t, c) => t + f(c), 0);
  return (
    <>
      <div className="con-title"><h1>Overview</h1><button type="button" className="btn btn-primary" onClick={() => go('new')}><Icon name="plus" size={16} />New client</button></div>

      <section className="panel" aria-label="Needs your attention">
        <h2>Needs your attention</h2>
        {list.length ? (
          <ul className="con-todo">
            {list.map((a) => (
              <li key={a.id} className={a.level === 'high' ? 'hi' : ''}>
                <Icon name={a.level === 'high' ? 'alert' : 'info'} size={17} /><span>{a.text}</span>
                {a.clientId ? <button type="button" className="btn btn-ghost btn-sm" onClick={() => go('client', a.clientId)}>Open client</button>
                  : a.page ? <button type="button" className="btn btn-ghost btn-sm" onClick={() => go(a.page!)}>Look</button> : null}
              </li>
            ))}
          </ul>
        ) : <p className="set-p">Nothing right now.</p>}
      </section>

      <dl className="con-figs">
        <div><dt>Clients</dt><dd>{clients.length}</dd><small>{n((c) => c.payment === 'paid')} paying, {n((c) => c.payment === 'trial')} on a free trial</small></div>
        <div><dt>Behind with payment</dt><dd>{n((c) => c.payment === 'overdue' || c.payment === 'trial_over')}</dd><small>{n((c) => c.state === 'suspended')} deactivated</small></div>
        <div><dt>People at clients</dt><dd>{sum((c) => c.people).toLocaleString('en')}</dd><small>{sum((c) => c.active7).toLocaleString('en')} active in the last 7 days</small></div>
        <div><dt>Online now</dt><dd>{o.system.people}</dd><small>{plural(o.system.calls, 'call')} in progress</small></div>
      </dl>

      <section className="panel" aria-label="Activity"><h2>Activity in the last 30 days</h2><Activity days={o.days} /></section>

      <div className="con-two">
        <section className="panel" aria-label="Online versions">
          <h2>Online versions</h2>
          <ul className="con-inst">
            {[...(instances ?? [])].reverse().map((i) => (
              <li key={i.lane}><b>{i.name}</b><UpTag i={i} />
                {i.url ? <a className="btn btn-ghost btn-sm" href={i.url} target="_blank" rel="noreferrer">Open {i.name}<Icon name="external" size={14} /></a>
                  : <button type="button" className="btn btn-ghost btn-sm" onClick={() => go('environments')}>Set up</button>}
              </li>
            ))}
            {!instances ? <li>Checking…</li> : null}
          </ul>
        </section>
        <ServerPanel s={o.system} room={o.room} />
      </div>
    </>
  );
}

function ServerPanel({ s, room }: { s: ServerState; room: ConsoleOverview['room'] }) {
  const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const used = (x: { total: number; free: number }) => ({ pct: Math.round((1 - x.free / x.total) * 100), text: `${formatBytes(x.total - x.free)} of ${formatBytes(x.total)}` });
  const bars = [['Memory', used(s.memory)], ...(s.disk ? [['Disk', used(s.disk)]] : [])] as [string, { pct: number; text: string }][];
  return (
    <section className="panel" aria-label="Server">
      <h2>Server</h2>
      {bars.map(([name, u]) => <div className="usage" key={name}><span>{name}</span><b>{u.text}</b><i aria-hidden="true"><i style={{ width: `${u.pct}%` }} /></i></div>)}
      <Given label="Places given to clients" given={room.peopleGiven} of={room.people} unit="people" />
      <dl className="con-dl">
        <dt>Database</dt><dd>{formatBytes(s.database)}</dd>
        <dt>Last backup</dt><dd>{s.lastBackup ? when(s.lastBackup) : 'Not recorded yet'}</dd>
        <dt>Files at Wasabi</dt><dd>{s.bucket ? `${formatBytes(s.bucket.bytes)} in ${plural(s.bucket.buckets, 'client bucket')}${s.bucket.waiting ? `, ${s.bucket.waiting} waiting` : ''}` : 'Not set up'}</dd>
        <dt>Email</dt><dd>{s.mail === 'none' ? 'Not set up' : 'Set up'}</dd>
        <dt>Call relay</dt><dd>{s.relay ? 'On' : 'Not set up'}</dd>
        <dt>Running since</dt><dd>{when(s.startedAt)}</dd>
      </dl>
    </section>
  );
}
