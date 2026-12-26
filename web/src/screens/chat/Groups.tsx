import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useAuth } from '../../lib/auth';
import { useChat } from '../../lib/chat';
import { plural } from '../../lib/chatRules';
import type { Conversation, Profile, PublicConversation } from '../../lib/types';
import { Avatar } from '../../ui/Avatar';
import { Icon } from '../../ui/Icon';
import type { IconName } from '../../ui/iconPaths';
import { tr } from '../../lib/i18n';

export const GROUP_NAME_MAX = 40;
const CHANNEL_NAME = /^[a-z0-9][a-z0-9_-]{0,79}$/;

/** Is the signed-in person an admin of this group or channel? Workspace admins count too. */
export function useIsAdmin(c: Conversation | null): boolean {
  const { me } = useAuth();
  if (!c || !me || c.kind === 'dm') return false;
  return c.roles[me.id] === 'admin' || me.role === 'admin';
}

/** The design's on/off switch row (".tg" with ".sw"), as an accessible switch. */
export function Toggle({ icon, label, on, onChange, disabled }: { icon: IconName; label: string; on: boolean; onChange(v: boolean): void; disabled?: boolean }) {
  return (
    <button type="button" className="tg" role="switch" aria-checked={on} disabled={disabled} onClick={() => onChange(!on)}>
      <Icon name={icon} />{label}<span className={`sw ${on ? '' : 'off'}`} aria-hidden="true" />
    </button>
  );
}

/** The design's Private / Public segmented choice. */
function Privacy({ isPrivate, onChange, compact }: { isPrivate: boolean; onChange(v: boolean): void; compact?: boolean }) {
  const { workspace } = useAuth();
  return (
    <div className="seg" role="radiogroup" aria-label="Privacy">
      <button type="button" role="radio" aria-checked={isPrivate} className={isPrivate ? 'on' : ''} onClick={() => onChange(true)}>
        <Icon name="lock" /><div><b>Private</b>{compact ? null : <small>Invite only, hidden from search</small>}</div>
      </button>
      <button type="button" role="radio" aria-checked={!isPrivate} className={!isPrivate ? 'on' : ''} onClick={() => onChange(false)}>
        <Icon name="globe" /><div><b>Public</b>{compact ? null : <small>Anyone in {workspace?.name ?? 'the workspace'} can join</small>}</div>
      </button>
    </div>
  );
}

/**
 * Pick people: chips for those chosen, a search box, and suggestions with checkboxes
 * (the design's ".chips" + ".sugg"). Used by "Create group" and "Add people".
 */
export function PeoplePicker({ chosen, setChosen, exclude = [], only, label }: { chosen: string[]; setChosen(ids: string[]): void; exclude?: string[]; only?: string[]; label: string }) {
  const { people, presence, me } = useAuth();
  const [q, setQ] = useState('');
  const pool = people.filter((p) => p.id !== me?.id && !exclude.includes(p.id) && (!only || only.includes(p.id)));
  const term = q.trim().toLowerCase();
  const matches = pool.filter((p) => !term || p.fullName.toLowerCase().includes(term) || p.email.toLowerCase().includes(term) || (p.department ?? '').toLowerCase().includes(term));
  const toggle = (id: string) => setChosen(chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id]);
  const byId = (id: string) => people.find((p) => p.id === id);
  return (
    <div className="field">
      <label className="flabel" htmlFor="pick-people">{label} · {chosen.length} selected</label>
      <div className="inp pick-inp">
        <div className="chips">
          {chosen.map((id) => {
            const p = byId(id);
            return p ? (
              <span className="c" key={id}>
                <Avatar person={p} size={22} />{p.fullName.split(' ')[0]}
                <button type="button" onClick={() => toggle(id)} aria-label={`Remove ${p.fullName}`}><Icon name="x" /></button>
              </span>
            ) : null;
          })}
          <input id="pick-people" value={q} onChange={(e) => setQ(e.target.value)} placeholder={chosen.length ? '' : 'Search people'} autoComplete="off" />
        </div>
      </div>
      <div className="sugg pick-list" role="group" aria-label="People">
        {matches.length ? matches.map((p) => {
          const on = chosen.includes(p.id);
          return (
            <button type="button" key={p.id} role="checkbox" aria-checked={on} onClick={() => toggle(p.id)}>
              <Avatar person={p} size={28} status={presence[p.id] ?? 'offline'} />
              <div><b>{p.fullName}</b><small>{[p.department, p.email].filter(Boolean).join(' · ')}</small></div>
              <span className={`cbx ${on ? 'on' : ''}`} aria-hidden="true">{on ? <Icon name="check" /> : null}</span>
            </button>
          );
        }) : <p className="muted pad">{pool.length ? 'No one matches.' : 'Everyone is already here.'}</p>}
      </div>
    </div>
  );
}

/** Close on Escape and keep focus inside the window while it's open. */
export function Modal({ label, onClose, children, className = '' }: { label: string; onClose(): void; children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    (ref.current?.querySelector<HTMLElement>('input') ?? ref.current?.querySelector<HTMLElement>('button'))?.focus();
  }, []);
  return (
    <div className="overlay" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && onClose()} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <div className={`modal ${className}`} role="dialog" aria-modal="true" aria-label={label} ref={ref}>{children}</div>
    </div>
  );
}

/** The design's "Create a new group" window (d-group). */
export function CreateGroupModal({ onClose }: { onClose(): void }) {
  const chat = useChat();
  const [name, setName] = useState('');
  const [isPrivate, setPrivate] = useState(true);
  const [chosen, setChosen] = useState<string[]>([]);
  const [calls, setCalls] = useState(true);
  const [share, setShare] = useState(true);
  const [files, setFiles] = useState(true);
  const [mute, setMute] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const n = name.trim();
    if (!n) return setErr('Give the group a name.');
    setBusy(true);
    const id = await chat.createGroup({ name: n, isPrivate, memberIds: chosen, allowCalls: calls, allowScreenShare: share, allowFiles: files });
    if (id && mute) await chat.setMuted(id, true);
    setBusy(false);
    if (id) onClose();
  };

  return (
    <Modal label="Create a new group" onClose={onClose}>
      <form onSubmit={submit}>
        <div className="mh">
          <span className="gi"><Icon name="users" size={24} /></span>
          <div><h3>Create a new group</h3><p>Groups bring the right people together for chat, audio calls and file sharing.</p></div>
          <button type="button" className="icon-btn" style={{ marginLeft: 'auto' }} onClick={onClose} aria-label="Close"><Icon name="x" /></button>
        </div>
        <div className="mb">
          <div className="field">
            <label className="flabel" htmlFor="group-name">Group name</label>
            <div className={`inp ${err ? 'bad' : ''}`}>
              <input id="group-name" value={name} maxLength={GROUP_NAME_MAX} onChange={(e) => { setName(e.target.value); setErr(''); }} placeholder="Q1 Launch Squad" aria-invalid={!!err} aria-describedby={err ? 'group-name-err' : undefined} />
              <span className="count">{name.length}/{GROUP_NAME_MAX}</span>
            </div>
            {err ? <p className="ferr" id="group-name-err">{err}</p> : null}
          </div>
          <div className="field"><span className="flabel">Privacy</span><Privacy isPrivate={isPrivate} onChange={setPrivate} /></div>
          <PeoplePicker label="Add members" chosen={chosen} setChosen={setChosen} />
          <div className="toggles">
            <Toggle icon="phone" label="Audio huddles" on={calls} onChange={setCalls} />
            <Toggle icon="share" label="Screen sharing" on={share} onChange={setShare} />
            <Toggle icon="clip" label="File sharing" on={files} onChange={setFiles} />
            <Toggle icon="bell" label="Mute notifications" on={mute} onChange={setMute} />
          </div>
        </div>
        <div className="mf">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={busy}><Icon name="check" size={16} />{busy ? 'Creating…' : 'Create group'}</button>
        </div>
      </form>
    </Modal>
  );
}

/**
 * NEW: browse public channels and groups to join. Workspace admins can also
 * create a channel here (channels are workspace-wide, so only admins make them).
 */
export function BrowseModal({ onClose, onNewGroup }: { onClose(): void; onNewGroup(): void }) {
  const chat = useChat();
  const { me, workspace } = useAuth();
  const [list, setList] = useState<PublicConversation[] | null>(null);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');
  const [isPrivate, setPrivate] = useState(false);
  const [err, setErr] = useState('');
  const isWsAdmin = me?.role === 'admin';

  useEffect(() => {
    let live = true;
    void chat.browse().then((l) => live && setList(l));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const join = async (id: string) => {
    if (await chat.join(id)) onClose();
  };
  const create = async (e: FormEvent) => {
    e.preventDefault();
    const n = name.trim().toLowerCase();
    if (!CHANNEL_NAME.test(n)) return setErr('Use lower-case letters, numbers and dashes, like product-launch.');
    if (await chat.createChannel(n, isPrivate, desc)) onClose();
  };

  return (
    <Modal label="Browse channels and groups" onClose={onClose}>
      <div className="mh">
        <span className="gi"><Icon name="hash" size={24} /></span>
        <div><h3>Browse channels and groups</h3><p>Join any public channel or group in {workspace?.name ?? 'the workspace'}.</p></div>
        <button type="button" className="icon-btn" style={{ marginLeft: 'auto' }} onClick={onClose} aria-label="Close"><Icon name="x" /></button>
      </div>
      {creating ? (
        <form onSubmit={create}>
          <div className="mb">
            <div className="field">
              <label className="flabel" htmlFor="chan-name">Channel name</label>
              <div className={`inp ${err ? 'bad' : ''}`}><Icon name="hash" size={16} /><input id="chan-name" value={name} maxLength={80} onChange={(e) => { setName(e.target.value.toLowerCase().replace(/\s+/g, '-')); setErr(''); }} placeholder="product-launch" aria-invalid={!!err} /></div>
              {err ? <p className="ferr">{err}</p> : null}
            </div>
            <div className="field">
              <label className="flabel" htmlFor="chan-desc">Description (optional)</label>
              <div className="inp"><input id="chan-desc" value={desc} maxLength={250} onChange={(e) => setDesc(e.target.value)} placeholder="What is this channel about?" /></div>
            </div>
            <div className="field"><span className="flabel">Privacy</span><Privacy isPrivate={isPrivate} onChange={setPrivate} /></div>
            <p className="hint" style={{ margin: 0 }}>{isPrivate ? 'Only you to start with. Add people from the channel details.' : 'Everyone in the workspace is added.'}</p>
          </div>
          <div className="mf">
            <button type="button" className="btn btn-ghost" onClick={() => setCreating(false)}>Back</button>
            <button type="submit" className="btn btn-primary"><Icon name="check" size={16} />Create channel</button>
          </div>
        </form>
      ) : (
        <>
          <div className="browse-list">
            {list === null ? <p className="muted pad">Loading…</p> : list.length === 0 ? <p className="muted pad">You're in every public channel and group.</p> : null}
            {list?.map(({ conversation: c, memberCount }) => (
              <div className="brow" key={c.id}>
                <span className="av sq chan-av" aria-hidden="true"><Icon name={c.kind === 'group' ? 'users' : 'hash'} size={18} /></span>
                <div><b>{c.kind === 'channel' ? '#' : ''}{c.name}</b><small>{c.kind === 'group' ? 'Group' : 'Channel'} · {plural(memberCount, 'member')}{c.topic ? ` · ${c.topic}` : ''}</small></div>
                <button type="button" className="btn btn-primary btn-sm" onClick={() => void join(c.id)} aria-label={`Join ${c.name}`}>Join</button>
              </div>
            ))}
          </div>
          <div className="mf">
            <button type="button" className="btn btn-ghost" onClick={onNewGroup}><Icon name="users" size={16} />New group</button>
            {isWsAdmin ? <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}><Icon name="plus" size={16} />New channel</button> : null}
          </div>
        </>
      )}
    </Modal>
  );
}

/**
 * Members and settings for a channel or group, shown inside the details panel.
 * Everyone sees members and can mute or leave; admins can add and remove people,
 * change roles, rename, and change privacy and permissions.
 */
export function ConversationAdmin({ c, onClose }: { c: Conversation; onClose(): void }) {
  const chat = useChat();
  const { me, people, presence } = useAuth();
  const isAdmin = useIsAdmin(c);
  const meId = me?.id ?? '';
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(c.name);
  const [topic, setTopic] = useState(c.topic ?? '');
  const [adding, setAdding] = useState(false);
  const [toAdd, setToAdd] = useState<string[]>([]);
  const [openMember, setOpenMember] = useState<string | null>(null);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const isGeneral = c.kind === 'channel' && c.name === 'general';
  const noun = c.kind === 'group' ? tr('group') : tr('channel');

  const members = useMemo(
    () =>
      people
        .filter((p) => c.memberIds.includes(p.id))
        .sort((a, b) => Number(c.roles[b.id] === 'admin') - Number(c.roles[a.id] === 'admin') || a.fullName.localeCompare(b.fullName)),
    [people, c],
  );
  const set = (s: Parameters<typeof chat.updateConversation>[1]) => void chat.updateConversation(c.id, s);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (await chat.updateConversation(c.id, { name, topic })) setEditing(false);
  };
  const add = async () => {
    if (toAdd.length && (await chat.addMembers(c.id, toAdd))) {
      setToAdd([]);
      setAdding(false);
    }
  };

  const member = (p: Profile) => {
    const admin = c.roles[p.id] === 'admin';
    const open = openMember === p.id;
    return (
      <div key={p.id}>
        <div className="mem">
          <Avatar person={p} size={30} status={presence[p.id] ?? 'offline'} />
          <div><b>{p.fullName}{p.id === meId ? ' (you)' : ''}</b><small>{p.department ?? p.title ?? ''}</small></div>
          {admin ? <span className="tag">Admin</span> : null}
          {isAdmin && p.id !== meId ? (
            <button type="button" className="icon-btn mem-more" aria-expanded={open} aria-label={`Options for ${p.fullName}`} onClick={() => setOpenMember(open ? null : p.id)}><Icon name="more" size={16} /></button>
          ) : null}
        </div>
        {open ? (
          <div className="mem-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => { void chat.setRole(c.id, p.id, admin ? 'member' : 'admin'); setOpenMember(null); }}>{admin ? 'Remove admin' : 'Make admin'}</button>
            {!isGeneral ? <button type="button" className="btn btn-danger btn-sm" onClick={() => { void chat.removeMember(c.id, p.id); setOpenMember(null); }}>Remove from {noun}</button> : null}
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <>
      <div className="rsec">
        <h5>About{isAdmin && !editing ? <button type="button" className="link-btn" onClick={() => { setName(c.name); setTopic(c.topic ?? ''); setEditing(true); }}>Edit</button> : null}</h5>
        {editing ? (
          <form onSubmit={save} className="pp-form">
            <div className="field">
              <label className="flabel" htmlFor="conv-name">Name</label>
              <div className="inp"><input id="conv-name" value={name} maxLength={c.kind === 'group' ? GROUP_NAME_MAX : 80} onChange={(e) => setName(c.kind === 'channel' ? e.target.value.toLowerCase().replace(/\s+/g, '-') : e.target.value)} disabled={isGeneral} /></div>
            </div>
            <div className="field">
              <label className="flabel" htmlFor="conv-topic">Description</label>
              <div className="inp"><textarea id="conv-topic" rows={3} value={topic} maxLength={250} onChange={(e) => setTopic(e.target.value)} /></div>
            </div>
            <div className="row-btns">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(false)}>Cancel</button>
              <button type="submit" className="btn btn-primary btn-sm">Save</button>
            </div>
          </form>
        ) : (
          <p className="about">{c.topic || 'No description yet.'}</p>
        )}
      </div>

      {isAdmin ? (
        <div className="rsec">
          <h5>Settings</h5>
          {!isGeneral ? <div style={{ marginBottom: 10 }}><Privacy compact isPrivate={c.isPrivate} onChange={(v) => set({ isPrivate: v })} /></div> : null}
          <div className="toggles one">
            <Toggle icon="phone" label="Audio huddles" on={c.allowCalls} onChange={(v) => set({ allowCalls: v })} />
            <Toggle icon="share" label="Screen sharing" on={c.allowScreenShare} onChange={(v) => set({ allowScreenShare: v })} />
            <Toggle icon="clip" label="File sharing" on={c.allowFiles} onChange={(v) => set({ allowFiles: v })} />
            <Toggle icon="msg" label="Only admins can post" on={c.posting === 'admins'} onChange={(v) => set({ posting: v ? 'admins' : 'everyone' })} />
          </div>
        </div>
      ) : null}

      <div className="rsec">
        <h5>Members · {members.length}{isAdmin && !isGeneral && !adding ? <button type="button" className="link-btn" onClick={() => setAdding(true)}>+ Add people</button> : null}</h5>
        {adding ? (
          <div className="add-people">
            <PeoplePicker label="Add people" chosen={toAdd} setChosen={setToAdd} exclude={c.memberIds} />
            <div className="row-btns">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setAdding(false); setToAdd([]); }}>Cancel</button>
              <button type="button" className="btn btn-primary btn-sm" disabled={!toAdd.length} onClick={() => void add()}>Add {toAdd.length || ''}</button>
            </div>
          </div>
        ) : null}
        {members.map(member)}
      </div>

      <div className="rsec">
        <div className="toggles one">
          <Toggle icon="bell" label="Mute notifications" on={c.mutedBy.includes(meId)} onChange={(v) => void chat.setMuted(c.id, v)} />
        </div>
        {!isGeneral ? (
          confirmLeave ? (
            <div className="confirm" role="alert">
              Leave this {noun}?{c.isPrivate ? ' You’ll need an invite to come back.' : ''}
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConfirmLeave(false)}>Cancel</button>
              <button type="button" className="btn btn-danger btn-sm" onClick={async () => { if (await chat.leave(c.id)) onClose(); }}>Leave</button>
            </div>
          ) : (
            <button type="button" className="btn btn-ghost btn-block leave-btn" onClick={() => setConfirmLeave(true)}><Icon name="left" size={16} />Leave {noun}</button>
          )
        ) : null}
      </div>
    </>
  );
}

/** The design's mobile "New group" screen (m-group). */
export function MobileNewGroup({ onCancel }: { onCancel(): void }) {
  const chat = useChat();
  const { people, presence, me } = useAuth();
  const [name, setName] = useState('');
  const [isPrivate, setPrivate] = useState(true);
  const [chosen, setChosen] = useState<string[]>([]);
  const [q, setQ] = useState('');
  const [err, setErr] = useState('');
  const pool = people.filter((p) => p.id !== me?.id);
  const term = q.trim().toLowerCase();
  const toggle = (id: string) => setChosen(chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id]);

  const create = async () => {
    if (!name.trim()) return setErr('Give the group a name.');
    const id = await chat.createGroup({ name: name.trim(), isPrivate, memberIds: chosen, allowCalls: true, allowScreenShare: true, allowFiles: true });
    if (id) onCancel();
  };

  return (
    <div className="mob-group">
      <div className="navbar">
        <button type="button" onClick={onCancel}>Cancel</button>
        <b>New group</b>
        <button type="button" style={{ fontWeight: 700 }} onClick={() => void create()}>Create</button>
      </div>
      <div className="mob-scroll">
        <div className="gphoto" aria-hidden="true"><Icon name="users" /></div>
        <div style={{ padding: '16px 20px 0' }}>
          <div className={`inp ${err ? 'bad' : ''}`} style={{ fontSize: 16, fontWeight: 600 }}>
            <input value={name} maxLength={GROUP_NAME_MAX} onChange={(e) => { setName(e.target.value); setErr(''); }} placeholder="Group name" aria-label="Group name" />
          </div>
          {err ? <p className="ferr">{err}</p> : null}
          <div className="mpriv" role="radiogroup" aria-label="Privacy">
            <button type="button" role="radio" aria-checked={isPrivate} className={isPrivate ? 'on' : ''} onClick={() => setPrivate(true)}><Icon name="lock" size={15} /> Private</button>
            <button type="button" role="radio" aria-checked={!isPrivate} className={!isPrivate ? 'on' : ''} onClick={() => setPrivate(false)}><Icon name="globe" size={15} /> Public</button>
          </div>
        </div>
        <div className="sect mob-cap">Members · {chosen.length}</div>
        {chosen.length ? (
          <div className="mchips">
            {chosen.map((id) => {
              const p = people.find((x) => x.id === id);
              return p ? (
                <div key={id}>
                  <Avatar person={p} size={54} />
                  <button type="button" className="x" onClick={() => toggle(id)} aria-label={`Remove ${p.fullName}`}><Icon name="x" /></button>
                  {p.fullName.split(' ')[0]}
                </div>
              ) : null;
            })}
          </div>
        ) : null}
        <div style={{ padding: '4px 20px' }}>
          <label className="msearch" style={{ margin: '6px 0 4px' }}>
            <Icon name="search" size={17} />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search people" aria-label="Search people" />
          </label>
          {pool.filter((p) => !term || p.fullName.toLowerCase().includes(term)).map((p) => {
            const on = chosen.includes(p.id);
            return (
              <button type="button" key={p.id} className="frow mpick" role="checkbox" aria-checked={on} onClick={() => toggle(p.id)}>
                <Avatar person={p} size={42} status={presence[p.id] ?? 'offline'} />
                <div><b>{p.fullName}</b><small>{p.department ?? p.title ?? ''}</small></div>
                <span className={`cbx ${on ? 'on' : ''}`} aria-hidden="true">{on ? <Icon name="check" /> : null}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

