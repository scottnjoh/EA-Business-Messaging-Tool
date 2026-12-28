import { callClock, useNow } from '../../lib/calls';
import type { MiniAction, MiniView } from '../../lib/miniCall';
import { Avatar } from '../../ui/Avatar';
import { Icon } from '../../ui/Icon';
import { Wave } from './CallParts';
import type { ReactNode } from 'react';

/** What the small floating call window shows. It can be dragged by its top and its middle. */
export function MiniCall({ view, picture, act, closable = false }: { view: MiniView; picture: ReactNode; act(a: MiniAction): void; closable?: boolean }) {
  const now = useNow();
  const drag = { 'data-tauri-drag-region': true };
  const you = view.people.at(-1);
  const others = view.people.slice(0, -1);
  const shown = others.length ? others : view.people;
  const speaker = others.find((p) => p.speaking);
  const first = (p: { fullName: string }) => p.fullName.split(' ')[0];
  return (
    <div className="mini-call" role="region" aria-label="Call">
      <div className="mini-h" {...drag}>
        <b {...drag}>{view.title}</b>
        <span className="mini-clock" role="timer" aria-label="Call length" {...drag}>{view.startedAt ? callClock(view.startedAt, now) : '0:00'}</span>
        {closable ? <button type="button" onClick={() => act('close')} aria-label="Hide this small window" title="Hide this small window until your next call"><Icon name="x" size={15} /></button> : null}
      </div>
      <div className="mini-m" {...drag}>
        {picture ?? (
          <div className="mini-people" {...drag}>
            {shown.slice(0, 4).map((p) => (
              <span key={p.id} className={`mini-p ${p.speaking ? 'speaking' : ''}`} {...drag}><Avatar person={p} size={shown.length > 2 ? 48 : 64} /></span>
            ))}
            {shown.length > 4 ? <span className="mini-more" {...drag}>+{shown.length - 4}</span> : null}
          </div>
        )}
        <p className="mini-s" role="status" {...drag}>
          {view.trouble ? view.trouble
            : speaker ? <><Wave />{first(speaker)}</>
            : view.sharing ? 'You’re sharing your screen'
            : !others.length ? 'Nobody else is here yet'
            : view.muted && you ? 'Your microphone is off' : null}
        </p>
      </div>
      <div className="mini-b">
        <button type="button" className={view.muted ? 'off' : ''} onClick={() => act('mute')} aria-pressed={view.muted}><Icon name={view.muted ? 'micoff' : 'mic'} />{view.muted ? 'Unmute' : 'Mute'}</button>
        <button type="button" onClick={() => act('back')}><Icon name="external" />Open call</button>
        <button type="button" className="end" onClick={() => act('end')} aria-label="Leave the call" title="Leave the call"><Icon name="phoneoff" /></button>
      </div>
    </div>
  );
}
