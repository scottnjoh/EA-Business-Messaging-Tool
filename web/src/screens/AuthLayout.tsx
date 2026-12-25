import { BrandMark } from './BrandMark';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from '../ui/Icon';
import { Avatar } from '../ui/Avatar';
import { LanguageButton } from '../ui/LanguageButton';
import { runningAsApp } from '../lib/install';

const YEAR = new Date().getFullYear();

/**
 * Two-pane layout of the design's sign-in screen (d-login): brand story on the
 * left, form card on the right. Reset-password and accept-invite screens reuse it.
 */
export function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="login">
      <div className="lpane" aria-hidden="false">
        <span className="blob login-blob" aria-hidden="true" />
        {runningAsApp() ? <div className="brand"><BrandMark />EA Meet</div>
          : <Link to="/home" className="brand" aria-label="EA Meet home"><BrandMark />EA Meet</Link>}
        <h1>
          Conversations that <span>move work forward.</span>
        </h1>
        <p className="lead">
          One secure place for your team’s chats, audio calls, screen sharing and files — built on WebRTC for crisp, real-time collaboration.
        </p>
        <div className="feats">
          <div><Icon name="msg" />Channels &amp; groups</div>
          <div><Icon name="phone" />HD audio calls</div>
          <div><Icon name="share" />Screen sharing</div>
          <div><Icon name="clip" />Secure file sharing</div>
        </div>
        <div className="floaty" style={{ right: 70, bottom: 250 }} aria-hidden="true">
          <Avatar person={{ fullName: 'Amara Okafor', color: 1, avatarUrl: null }} size={34} />
          <div><b>Amara Okafor</b><small>Launch deck is ready 🔥</small></div>
        </div>
        <div className="floaty floaty-call" style={{ right: 150, bottom: 110 }} aria-hidden="true">
          <span className="floaty-ic"><Icon name="phone" /></span>
          <div>
            <b>Huddle · 4 people</b>
            <small style={{ color: '#FBE3DF', display: 'flex', alignItems: 'center', gap: 6 }}>
              <span className="wave"><i /><i /><i /><i /><i /></span> Kofi is speaking
            </small>
          </div>
        </div>
        <div className="login-foot">© {YEAR} EA Meet</div>
      </div>
      <main className="rpane">
        <div className="form">{children}<LanguageButton className="lang-btn" /></div>
      </main>
    </div>
  );
}

/** Labelled text input styled as the design's `.field` + `.inp`. */
export function Field(props: {
  id: string;
  label: string;
  icon: Parameters<typeof Icon>[0]['name'];
  type?: string;
  value: string;
  onChange(v: string): void;
  autoComplete?: string;
  error?: string | null;
  autoFocus?: boolean;
  trailing?: ReactNode;
  inputMode?: 'numeric' | 'text' | 'email';
}) {
  const errId = `${props.id}-err`;
  return (
    <div className="field">
      <label htmlFor={props.id}>{props.label}</label>
      <div className={`inp ${props.error ? 'bad' : ''}`}>
        <Icon name={props.icon} size={17} />
        <input
          id={props.id}
          type={props.type ?? 'text'}
          value={props.value}
          onChange={(e) => props.onChange(e.target.value)}
          autoComplete={props.autoComplete}
          autoFocus={props.autoFocus}
          inputMode={props.inputMode}
          aria-invalid={props.error ? true : undefined}
          aria-describedby={props.error ? errId : undefined}
        />
        {props.trailing}
      </div>
      {props.error ? <p className="ferr" id={errId}>{props.error}</p> : null}
    </div>
  );
}

/** Lock line under each auth form. Wording changed from the design's "end-to-end" claim, which would not be accurate. */
export function SecureNote() {
  return (
    <p className="secure-note">
      <Icon name="lock" size={12} /> Encrypted in transit
    </p>
  );
}
