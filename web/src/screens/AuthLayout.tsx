import { BrandMark } from './BrandMark';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from '../ui/Icon';
import { LanguageButton } from '../ui/LanguageButton';
import { runningAsApp } from '../lib/install';

/**
 * Two-pane sign-in screen: what EA Meet is and who runs it on the left, the form on the right. Reset-password and accept-invite screens reuse it.
 */
export function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="login">
      <div className="lpane" aria-hidden="false">
        {runningAsApp() ? <div className="brand"><BrandMark />EA Meet</div>
          : <Link to="/home" className="brand" aria-label="EA Meet home"><BrandMark />EA Meet</Link>}
        <h1>Chat, calls and files for your company.</h1>
        <p className="lead">What is said and shared stays in your company’s workspace.</p>
        <p className="login-foot">Made and run by Elite Advisors, Douala</p>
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
