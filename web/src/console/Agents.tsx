import { useEffect, useRef, useState } from 'react';
import { readAgents, type AgentsReport, type HelperState } from '../lib/consoleAgents';
import type { ConsoleOverview, Instance } from '../lib/consoleClients';
import { errText } from '../lib/format';
import { clientsApi } from './api';
import type { Go } from './Console';

const WORD: Record<HelperState, [string, string]> = { ok: ['Working', 'is-up'], problem: ['Look at this', 'is-down'], off: ['Not set up', ''], idle: ['Nothing yet', ''] };
const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
/** How many problems show before "Show all". */
const FIRST = 15;

/** EA Meet's automatic helpers: does each one work, and what went wrong, for all clients or one. */
export function AgentsPage({ o, instances, id, go, onRefresh }: { o: ConsoleOverview; instances: Instance[] | null; id?: string; go: Go; onRefresh(): Promise<void> }) {
  const client = o.clients.find((c) => c.id === id);
  const clientId = client?.id;
  const [got, setGot] = useState<{ r: AgentsReport; for?: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [all, setAll] = useState(false);
  const latest = useRef(0);
  useEffect(() => { // "o" is new after every refresh, so this follows
    const n = ++latest.current;
    clientsApi.agents(clientId).then(
      (r) => { if (n === latest.current) { setGot({ r, for: clientId }); setErr(null); } },
      (e) => { if (n === latest.current) setErr(errText(e)); });
  }, [clientId, o]);
  useEffect(() => setAll(false), [clientId]);

  const r = got && got.for === clientId ? got.r : null;
  const page = r ? readAgents(r, o, instances, clientId) : null;
  const names = new Map(page?.helpers.map((h) => [h.id, h.name]));
  const shown = page ? (all ? page.problems : page.problems.slice(0, FIRST)) : [];
  return (
    <>
      <div className="con-title">
        <div><h1>Agents</h1><p className="con-sub">The automatic helpers that run EA Meet. They never show messages or files.</p></div>
        <div className="con-check">
          <span className="con-muted" role="status">{r ? `Checked at ${new Date(r.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}` : 'Checking…'}</span>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => { setBusy(true); void onRefresh().finally(() => setBusy(false)); }}>{busy ? 'Checking…' : 'Check again'}</button>
        </div>
      </div>

      <div className="con-pick">
        <label className="con-label">Client
          <select className="con-input" value={clientId ?? ''} onChange={(e) => go('agents', e.target.value || undefined)}>
            <option value="">All clients</option>
            {[...o.clients].sort((a, b) => a.name.localeCompare(b.name)).map((c) => <option key={c.id} value={c.id}>{c.name}{c.house ? ' (runs EA Meet)' : ''}</option>)}
          </select>
        </label>
        {client ? <button type="button" className="con-linkbtn" onClick={() => go('client', client.id)}>Open {client.name}</button> : null}
      </div>

      {err ? <div className="con-note bad" role="alert">{err}</div> : null}
      {page ? (
        <>
          <section className="panel" aria-label="Agents">
            <ul className="con-agents">
              {page.helpers.map((h) => (
                <li key={h.id}>
                  <div><b>{h.name}</b><small>{h.does}</small></div>
                  <span>{h.says}</span>
                  <small>{h.at ? when(h.at) : 'Not yet'}</small>
                  <span className={`con-up ${WORD[h.state][1]}`}>{WORD[h.state][0]}</span>
                </li>
              ))}
            </ul>
          </section>

          <section className="panel" aria-label="Problems">
            <h2>{client ? `Problems at ${client.name}` : 'Problems'}</h2>
            {shown.length ? (
              <ul className="con-probs">
                {shown.map((p) => {
                  const c = o.clients.find((x) => x.id === p.clientId);
                  return (
                    <li key={p.id}>
                      <small>{p.at ? when(p.at) : 'Now'}</small>
                      <div><b>{names.get(p.helper)}</b><span>{p.text}</span></div>
                      {c && !client ? <button type="button" className="con-linkbtn" aria-label={`Show only ${c.name}`} onClick={() => go('agents', c.id)}>{c.name}</button> : null}
                    </li>
                  );
                })}
              </ul>
            ) : <p className="set-p">Nothing went wrong in the last {r!.days} days.</p>}
            {page.problems.length > shown.length ? <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAll(true)}>Show all {page.problems.length}</button> : null}
          </section>
        </>
      ) : null}
    </>
  );
}
