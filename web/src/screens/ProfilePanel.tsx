import { useEffect, useRef, useState, type FormEvent } from 'react';
import { backend } from '../lib/backend';
import { useAuth } from '../lib/auth';
import { AVATAR_COLORS } from '../lib/avatar';
import { statusLabel } from '../lib/presence';
import type { Profile } from '../lib/types';
import { validateAvatar, validateName, validateShort } from '../lib/validation';
import { Avatar } from '../ui/Avatar';
import { Icon } from '../ui/Icon';

/**
 * NEW PANEL (not in the design): profile view / edit, drawn as the design's
 * right-hand panel (".right" with ".rh" header and ".rsec" sections).
 */
export function ProfilePanel({ person, onClose, onMessage, onCall }: { person: Profile; onClose(): void; onMessage?(): void; onCall?(): void }) {
  const { me, presence, myStatus } = useAuth();
  const isMe = me?.id === person.id;
  const status = isMe ? myStatus : (presence[person.id] ?? 'offline');
  const [editing, setEditing] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);

  // Move focus into the panel when it opens (the parent remounts it per person via `key`).
  useEffect(() => {
    closeRef.current?.focus();
  }, []);

  return (
    <aside className="right profile-panel" aria-label={`${person.fullName} profile`}>
      <div className="rh">
        {isMe ? 'Your profile' : 'Profile'}
        <button ref={closeRef} className="icon-btn" onClick={onClose} aria-label="Close profile">
          <Icon name="x" />
        </button>
      </div>
      <div className="pp-scroll">
        <div className="rsec pp-head">
          <Avatar person={person} size={88} status={status} radius={26} />
          <h3>{person.fullName}</h3>
          <p>{[person.title, person.department].filter(Boolean).join(' · ') || 'No title yet'}</p>
          <span className={`pp-status ${status}`}><i />{statusLabel(status)}{person.statusText ? ` · ${person.statusText}` : ''}</span>
        </div>
        {editing && isMe ? (
          <EditProfile person={person} onDone={() => setEditing(false)} />
        ) : (
          <>
            <div className="rsec">
              <h5>Contact</h5>
              <div className="mem"><Icon name="mail" size={16} /><a href={`mailto:${person.email}`} className="link">{person.email}</a></div>
              {person.role === 'admin' ? <div className="mem"><Icon name="shield" size={16} />Workspace admin</div> : null}
            </div>
            {isMe ? (
              <div className="rsec">
                <button className="btn btn-ghost btn-block" onClick={() => setEditing(true)}><Icon name="pen" size={16} />Edit profile</button>
              </div>
            ) : (
              <div className="rsec pp-actions">
                <button className="btn btn-primary" onClick={onMessage} disabled={!onMessage}><Icon name="msg" size={16} />Message</button>
                <button className="btn btn-ghost" onClick={onCall} disabled={!onCall}><Icon name="phone" size={16} />Call</button>
              </div>
            )}
          </>
        )}
      </div>
    </aside>
  );
}

/** Also used on Settings -> Profile (there, `onDone` runs after saving and Cancel resets). */
export function EditProfile({ person, onDone, title: heading = 'Edit profile' }: { person: Profile; onDone(): void; title?: string }) {
  const { updateProfile } = useAuth();
  const [fullName, setFullName] = useState(person.fullName);
  const [title, setTitle] = useState(person.title ?? '');
  const [department, setDepartment] = useState(person.department ?? '');
  const [statusText, setStatusText] = useState(person.statusText ?? '');
  const [color, setColor] = useState(person.color);
  const [avatarUrl, setAvatarUrl] = useState(person.avatarUrl);
  const [errs, setErrs] = useState<Record<string, string | null>>({});
  const [busy, setBusy] = useState(false);

  async function pickPhoto(file: File | undefined) {
    if (!file) return;
    const v = validateAvatar(file);
    setErrs((e) => ({ ...e, photo: v }));
    if (v) return;
    setBusy(true);
    try {
      setAvatarUrl(await backend.uploadAvatar(person.id, file));
    } catch (err) {
      setErrs((e) => ({ ...e, photo: err instanceof Error ? err.message : 'Upload failed.' }));
    } finally {
      setBusy(false);
    }
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    const next = {
      fullName: validateName(fullName),
      title: validateShort(title),
      department: validateShort(department),
      statusText: validateShort(statusText, 100),
    };
    setErrs(next);
    if (Object.values(next).some(Boolean)) return;
    setBusy(true);
    try {
      await updateProfile({ fullName, title, department, statusText, color, avatarUrl });
      onDone();
    } catch (err) {
      setErrs({ form: err instanceof Error ? err.message : 'Could not save.' });
    } finally {
      setBusy(false);
    }
  }

  const input = (id: string, label: string, value: string, set: (v: string) => void, placeholder = '') => (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className={`inp ${errs[id] ? 'bad' : ''}`}>
        <input id={id} value={value} placeholder={placeholder} onChange={(e) => set(e.target.value)} aria-invalid={errs[id] ? true : undefined} />
      </div>
      {errs[id] ? <p className="ferr">{errs[id]}</p> : null}
    </div>
  );

  return (
    <form className="rsec pp-form" onSubmit={save} noValidate>
      <h5>{heading}</h5>
      <div className="field">
        <span className="flabel">Photo</span>
        <div className="pp-photo">
          <label className="btn btn-ghost">
            <Icon name="camera" size={16} />Upload photo
            <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(e) => void pickPhoto(e.target.files?.[0])} />
          </label>
          {avatarUrl ? <button type="button" className="link" onClick={() => setAvatarUrl(null)}>Remove</button> : null}
        </div>
        {errs.photo ? <p className="ferr">{errs.photo}</p> : <p className="hint">PNG, JPG or WebP, up to 2 MB.</p>}
      </div>
      <fieldset className="field">
        <legend className="flabel">Avatar colour</legend>
        <div className="swatches">
          {AVATAR_COLORS.map(([base, light], i) => (
            <label key={base} className={`swatch ${color === i ? 'on' : ''}`} style={{ background: `linear-gradient(135deg,${light},${base})` }}>
              <input type="radio" name="color" className="sr-only" checked={color === i} onChange={() => setColor(i)} aria-label={`Colour ${i + 1}`} />
              {color === i ? <Icon name="check" size={14} /> : null}
            </label>
          ))}
        </div>
      </fieldset>
      {input('fullName', 'Full name', fullName, setFullName)}
      {input('title', 'Job title', title, setTitle, 'e.g. Product lead')}
      {input('department', 'Department', department, setDepartment, 'e.g. Finance')}
      {input('statusText', 'Status message', statusText, setStatusText, 'e.g. In client meetings until 3pm')}
      {errs.form ? <p className="form-err" role="alert">{errs.form}</p> : null}
      <div className="pp-actions">
        <button type="button" className="btn btn-ghost" onClick={onDone}>Cancel</button>
        <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</button>
      </div>
    </form>
  );
}
