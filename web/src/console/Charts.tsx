import { useState } from 'react';
import type { Day } from '../lib/consoleClients';

const label = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
/** A round number at or above the highest bar, so the scale is easy to read. */
export function niceTop(max: number): number {
  if (max <= 4) return 4;
  const p = 10 ** Math.floor(Math.log10(max));
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((v) => v >= max && Number.isInteger(v)) ?? 10 * p;
}

/** One number per day for a month, as thin bars from zero. Point at a day (or use the arrow keys) to read it. */
function DayBars({ title, unit, days, pick, total }: { title: string; unit: [string, string]; days: Day[]; pick(d: Day): number; total: string }) {
  const [on, setOn] = useState<number | null>(null);
  const [W, H] = [300, 96];
  const top = niceTop(Math.max(0, ...days.map(pick)));
  const step = W / days.length;
  const say = (i: number) => `${label(days[i].day)}: ${pick(days[i]).toLocaleString('en')} ${pick(days[i]) === 1 ? unit[0] : unit[1]}`;
  return (
    <figure className="con-chart">
      <figcaption><b>{title}</b><span aria-live="polite">{on === null ? total : say(on)}</span></figcaption>
      <div className="con-plot">
        <span className="con-top" aria-hidden="true">{top.toLocaleString('en')}</span>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" tabIndex={0} aria-label={`${title}, last 30 days. ${total}. The table below has every day.`}
          onMouseLeave={() => setOn(null)} onBlur={() => setOn(null)}
          onKeyDown={(e) => {
            const d = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
            if (d) { e.preventDefault(); setOn(Math.min(days.length - 1, Math.max(0, (on ?? days.length) + d))); }
          }}>
          <line x1="0" x2={W} y1="0.5" y2="0.5" className="grid" /><line x1="0" x2={W} y1={H / 2} y2={H / 2} className="grid" />
          {days.map((d, i) => {
            const h = (pick(d) / top) * H;
            return (
              <g key={d.day} onMouseEnter={() => setOn(i)}>
                <rect x={i * step} width={step} y="0" height={H} fill={on === i ? 'rgba(43,47,54,.07)' : 'transparent'} />
                {h > 0 ? <rect x={i * step + 1.25} width={step - 2.5} y={H - Math.max(h, 1.5)} height={Math.max(h, 1.5)} rx="1.4" className="bar" /> : null}
              </g>
            );
          })}
          <line x1="0" x2={W} y1={H - 0.5} y2={H - 0.5} className="axis" />
        </svg>
      </div>
      <div className="con-x" aria-hidden="true"><span>{label(days[0].day)}</span><span>Today</span></div>
    </figure>
  );
}

export function Activity({ days }: { days: Day[] }) {
  const sum = (f: (d: Day) => number) => days.reduce((n, d) => n + f(d), 0);
  const avg = Math.round(sum((d) => d.people) / days.length);
  return (
    <>
      <div className="con-charts">
        <DayBars title="People using EA Meet" unit={['person', 'people']} days={days} pick={(d) => d.people} total={`${avg.toLocaleString('en')} a day on average`} />
        <DayBars title="Messages" unit={['message', 'messages']} days={days} pick={(d) => d.messages} total={`${sum((d) => d.messages).toLocaleString('en')} in 30 days`} />
        <DayBars title="Calls" unit={['call', 'calls']} days={days} pick={(d) => d.calls} total={`${sum((d) => d.calls).toLocaleString('en')} in 30 days`} />
      </div>
      <details className="con-days"><summary>Show as a table</summary>
        <div className="tbl"><table>
          <thead><tr><th>Day</th><th className="num">People</th><th className="num">Messages</th><th className="num">Calls</th></tr></thead>
          <tbody>{[...days].reverse().map((d) => <tr key={d.day}><td>{label(d.day)}</td><td className="num">{d.people}</td><td className="num">{d.messages}</td><td className="num">{d.calls}</td></tr>)}</tbody>
        </table></div>
      </details>
    </>
  );
}
