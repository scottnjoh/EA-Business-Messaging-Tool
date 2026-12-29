import { Icon } from './Icon';
import { passwordChecks, passwordStrength, type About } from '../lib/passwordRules';

const RULES: Record<string, string> = {
  length: '8 characters or more',
  letters: 'A capital letter and a small letter',
  number: 'A number',
  guess: 'Not a common password, and not your own name',
};
const STRENGTH = ['', 'Fair', 'Good', 'Strong', 'Very strong'];

/**
 * Under the box for a new password: how strong it is, and the rules ticked off while typing
 * (lib/passwordRules.ts). `about`: whose password it is, so their own name doesn't count.
 */
export function PasswordHelp({ pw, about }: { pw: string; about?: About }) {
  const strength = passwordStrength(pw, about);
  return (
    <div className="pw-help">
      <div className={`pw-meter s${strength}`} aria-hidden="true"><i /><i /><i /><i /></div>
      <p className="pw-strength" role="status">{strength ? <>Strength: <b>{STRENGTH[strength]}</b></> : pw ? 'Not strong enough yet' : 'Choose a password only you know'}</p>
      <ul>
        {passwordChecks(pw, about).map((c) => (
          <li key={c.id} className={c.ok ? 'ok' : ''}><span aria-hidden="true">{c.ok ? <Icon name="check" size={12} /> : null}</span>{RULES[c.id]}<span className="sr-only">{c.ok ? ': done' : ': not yet'}</span></li>
        ))}
      </ul>
      <p className="pw-tip">Tip: three or four words that don’t belong together are strong and easy to remember. Don’t reuse a password from another website.</p>
    </div>
  );
}

/** The eye at the end of a password box: shows what was typed, to check it. */
export function ShowHide({ shown, onToggle }: { shown: boolean; onToggle(): void }) {
  return (
    <button type="button" className="eye" onClick={onToggle} aria-label={shown ? 'Hide password' : 'Show password'} aria-pressed={shown}>
      <Icon name="eye" size={17} />
    </button>
  );
}
