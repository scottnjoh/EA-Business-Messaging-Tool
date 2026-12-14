import { useEffect, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { backend } from '../lib/backend';
import { useAuth } from '../lib/auth';
import type { Workspace } from '../lib/types';
import { Icon } from '../ui/Icon';
import { Modal } from './chat/Groups';

/**
 * NEW SCREENS (module 8, not in the design): workspace logo, switcher, "create a workspace"
 * and the screen for someone who isn't in any workspace yet. They reuse the design's
 * logo tile, popover and modal styles.
 */

const MAX_NAME = 60;

/** The workspace's picture, or its first letter on the design's gradient tile. */
export function WorkspaceLogo({ ws, size = 42, className = 'logo' }: { ws: Pick<Workspace, 'name' | 'logoUrl'> | null; size?: number; className?: string }) {
  const style = { width: size, height: size, fontSize: Math.round(size * 0.48) };
  if (ws?.logoUrl) return <img className={`${className} ws-img`} src={ws.logoUrl} alt="" style={style} />;
  return <span className={className} style={style} aria-hidden="true">{(ws?.name.trim()[0] ?? 'P').toUpperCase()}</span>;
}

/** The logo at the top of the rail: opens the workspace switcher. */
export function WorkspaceButton({ onSettings }: { onSettings(): void }) {
  const { workspace } = useAuth();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="ws-btn" onClick={() => setOpen(!open)} aria-expanded={open} aria-label={`Workspace: ${workspace?.name ?? ''}. Switch workspace`} title={workspace?.name}>
        <WorkspaceLogo ws={workspace} />
      </button>
      {/* Rendered at the page level so the rail's button styles don't apply inside it. */}
      {open ? createPortal(<WorkspaceSwitcher onClose={() => setOpen(false)} onSettings={() => { setOpen(false); onSettings(); }} />, document.body) : null}
    </>
  );
}

export function WorkspaceSwitcher({ onClose, onSettings, className = 'notif-pop ws-pop' }: { onClose(): void; onSettings(): void; className?: string }) {
  const { workspaces, workspace, switchWorkspace, me } = useAuth();
  const [creating, setCreating] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (creating) return;
    // Clicks on the logo itself toggle the switcher there, so they don't count as outside.
    const onDoc = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node) && !(e.target as Element).closest?.('.ws-btn')) onClose(); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [onClose, creating]);

  if (creating) return <CreateWorkspaceModal onClose={() => { setCreating(false); onClose(); }} />;
  return (
    <div className={className} role="dialog" aria-label="Workspaces" ref={ref}>
      <div className="np-h"><b>Workspaces</b><button type="button" className="icon-btn" onClick={onClose} aria-label="Close workspaces"><Icon name="x" size={16} /></button></div>
      <div className="np-list">
        {(workspaces ?? []).map((w) => (
          <button type="button" key={w.id} className={`np-item ${w.id === workspace?.id ? 'new' : ''}`} aria-current={w.id === workspace?.id ? 'true' : undefined}
            onClick={() => { switchWorkspace(w.id); onClose(); }}>
            <WorkspaceLogo ws={w} size={34} className="logo ws-mini" />
            <span className="hmain"><b>{w.name}</b><small>{w.myRole === 'admin' ? 'Admin' : 'Member'}</small></span>
            {w.id === workspace?.id ? <Icon name="check" size={16} /> : null}
          </button>
        ))}
      </div>
      <div className="ws-actions">
        <button type="button" className="btn btn-ghost btn-sm" onClick={onSettings}><Icon name="settings" size={15} />Workspace settings</button>
        {me?.owner ? <button type="button" className="btn btn-primary btn-sm" onClick={() => setCreating(true)}><Icon name="plus" size={15} />New workspace</button> : null}
      </div>
    </div>
  );
}

/** Owner only: name a new workspace. You become its admin and switch to it. */
export function CreateWorkspaceModal({ onClose }: { onClose(): void }) {
  const { refreshWorkspaces, switchWorkspace } = useAuth();
  return (
    <Modal label="Create a workspace" onClose={onClose}>
      <CreateWorkspaceForm onDone={async (w) => { await refreshWorkspaces(); switchWorkspace(w.id); onClose(); }} onCancel={onClose} />
    </Modal>
  );
}

function CreateWorkspaceForm({ onDone, onCancel }: { onDone(w: Workspace): void | Promise<void>; onCancel?(): void }) {
  const [name, setName] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const n = name.trim();
    if (!n) return setErr('Give the workspace a name.');
    setBusy(true);
    try {
      await onDone(await backend.createWorkspace(n));
    } catch (x) {
      setErr(x instanceof Error ? x.message : 'Could not create the workspace.');
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} noValidate>
      <div className="mh">
        <span className="gi"><Icon name="users" size={24} /></span>
        <div><h3>Create a workspace</h3><p>Each workspace has its own people, channels and meetings.</p></div>
        {onCancel ? <button type="button" className="icon-btn" style={{ marginLeft: 'auto' }} onClick={onCancel} aria-label="Close"><Icon name="x" /></button> : null}
      </div>
      <div className="mb">
        <div className="field">
          <label className="flabel" htmlFor="ws-name">Workspace name</label>
          <div className={`inp ${err ? 'bad' : ''}`}>
            <input id="ws-name" value={name} maxLength={MAX_NAME} placeholder="Elite Advisors" onChange={(e) => { setName(e.target.value); setErr(null); }}
              aria-invalid={!!err} aria-describedby={err ? 'ws-name-err' : undefined} />
            <span className="count">{name.length}/{MAX_NAME}</span>
          </div>
          {err ? <p className="ferr" id="ws-name-err" role="alert">{err}</p> : null}
        </div>
      </div>
      <div className="mf">
        {onCancel ? <button type="button" className="btn btn-ghost" onClick={onCancel}>Cancel</button> : null}
        <button type="submit" className="btn btn-primary" disabled={busy}><Icon name="check" size={16} />{busy ? 'Creating…' : 'Create workspace'}</button>
      </div>
    </form>
  );
}

/** Signed in, but not in any workspace yet. The owner creates the first one. */
export function NoWorkspace() {
  const { me, refreshWorkspaces, switchWorkspace } = useAuth();
  return (
    <div className="boot ws-none">
      <div className="modal" role="main">
        {me?.owner ? (
          <CreateWorkspaceForm onDone={async (w) => { await refreshWorkspaces(); switchWorkspace(w.id); }} />
        ) : (
          <div className="mb" style={{ padding: 24 }}>
            <h3>You’re not in a workspace yet</h3>
            <p className="set-p">Ask your admin to add you. You’ll see the workspace here as soon as they do.</p>
            <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => void refreshWorkspaces()}>Check again</button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => void backend.signOut()}>Sign out</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
