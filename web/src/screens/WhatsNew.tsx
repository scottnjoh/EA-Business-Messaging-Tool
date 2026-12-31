import { useWhatsNew } from '../lib/whatsNew';
import { Icon } from '../ui/Icon';

/** "A new version is ready", or after an update that installed itself, what changed. Never during a call. */
export function WhatsNew() {
  const news = useWhatsNew();
  if (!news) return null;
  const ready = news.kind === 'ready';
  const title = ready ? 'A new version of EA Meet is ready' : 'EA Meet was updated';
  return (
    <aside className="whats-new" aria-label={title}>
      <h2 role="status"><Icon name={ready ? 'download' : 'check'} size={18} />{title}</h2>
      <ul>{news.lines.map((l) => <li key={l}>{l}</li>)}</ul>
      {ready ? <p>{news.error ?? 'It takes a few seconds, and you stay signed in.'}</p> : null}
      <div className="whats-new-a">
        {ready ? <button type="button" className="btn btn-ghost btn-sm" disabled={news.busy} onClick={news.close}>Later</button> : null}
        <button type="button" className="btn btn-primary btn-sm" disabled={news.busy} onClick={news.update}>
          {!ready ? 'OK' : news.busy ? `Updating…${news.percent ? ` ${news.percent}%` : ''}` : 'Update now'}
        </button>
      </div>
    </aside>
  );
}
