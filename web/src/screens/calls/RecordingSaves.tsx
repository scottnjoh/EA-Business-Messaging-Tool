import { useEffect } from 'react';
import { useCalls } from '../../lib/calls';
import { said } from '../../lib/i18n';
import { Icon } from '../../ui/Icon';

/** Says where a recording went once it is saved, and what to do when it couldn't be. */
export function RecordingSaves() {
  const { recordings, retryRecording, downloadRecording, dismissRecording } = useCalls();
  // "Saved" goes away by itself; a failure stays until someone has dealt with it.
  useEffect(() => {
    const saved = recordings.filter((r) => r.state === 'saved');
    if (!saved.length) return;
    const t = window.setTimeout(() => saved.forEach((r) => dismissRecording(r.id)), 12_000);
    return () => window.clearTimeout(t);
  }, [recordings, dismissRecording]);
  if (!recordings.length) return null;
  return (
    <aside className="whats-new rec-saves" aria-label="Call recordings">
      {recordings.map((r) => (
        <div key={r.id}>
          <h2 role={r.state === 'failed' ? 'alert' : 'status'}>
            <Icon name={r.state === 'saved' ? 'check' : r.state === 'failed' ? 'alert' : 'rec'} size={18} />
            {r.state === 'saved' ? 'The recording is saved' : r.state === 'failed' ? 'The recording wasn’t saved' : 'Saving the recording…'}
          </h2>
          <p>
            {r.state === 'saved' ? 'You find it in the chat of the call, and on the Files page.'
              : r.state === 'failed' ? <>{r.error ? `${said(r.error)} ` : null}It is still on this device. Try again, or save it here before you close EA Meet.</>
                : 'Keep EA Meet open until this is done.'}
          </p>
          <small>{r.name}</small>
          {r.state === 'saving' ? null : (
            <div className="whats-new-a">
              {r.state === 'failed' ? <button type="button" className="btn btn-ghost btn-sm" onClick={() => downloadRecording(r.id)}>Save on this device</button> : null}
              {r.state === 'failed' ? <button type="button" className="btn btn-primary btn-sm" onClick={() => retryRecording(r.id)}>Try again</button> : null}
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => dismissRecording(r.id)}>{r.state === 'failed' ? 'Discard' : 'OK'}</button>
            </div>
          )}
        </div>
      ))}
    </aside>
  );
}
