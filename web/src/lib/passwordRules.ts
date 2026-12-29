/**
 * What makes a good new password. The server checks the same rule (server/src/passwords.mjs);
 * a test keeps the two equal.
 *
 * - 8 to 72 characters, with a capital letter, a small letter and a number;
 * - not one of the passwords everybody tries first ("Password1", "Azerty123"...);
 * - not the person's own name or email address.
 * Passwords chosen before this rule keep working: it is only asked of a new one.
 */
export const MIN_LENGTH = 8;

/** Letters only, small, after undoing the usual swaps (0 for o, @ for a...). */
export const COMMON = ['password', 'passwort', 'motdepasse', 'pass', 'passe', 'azerty', 'azertyuiop', 'qwerty', 'qwertyuiop', 'qwertz', 'asdf', 'asdfgh', 'asdfghjkl', 'zxcvbn', 'zxcvbnm',
  'abc', 'abcd', 'abcde', 'abcdef', 'abcdefg', 'abcdefgh', 'aaa', 'aaaa', 'welcome', 'bienvenue', 'bonjour', 'hello', 'salut', 'admin', 'administrator', 'administrateur', 'root', 'user', 'utilisateur',
  'login', 'connexion', 'letmein', 'iloveyou', 'jetaime', 'monkey', 'dragon', 'master', 'superman', 'batman', 'football', 'soccer', 'princess', 'sunshine', 'soleil', 'chocolat', 'chocolate',
  'secret', 'test', 'testing', 'demo', 'changeme', 'default', 'temp', 'temporary', 'guest', 'invite', 'trustno', 'freedom', 'liberte', 'whatever', 'computer', 'ordinateur', 'internet',
  'eameet', 'meet', 'eliteadvisors', 'elite', 'advisors', 'cameroun', 'cameroon', 'douala', 'yaounde', 'afrique', 'africa', 'lions', 'jesus', 'dieu', 'godisgood', 'blessed', 'grace',
  'january', 'february', 'march', 'april', 'june', 'july', 'august', 'september', 'october', 'november', 'december', 'janvier', 'fevrier', 'mars', 'avril', 'juin', 'juillet', 'aout', 'septembre', 'octobre', 'novembre', 'decembre',
  'monday', 'friday', 'sunday', 'lundi', 'vendredi', 'dimanche', 'summer', 'winter', 'spring', 'autumn', 'michael', 'jordan', 'liverpool', 'arsenal', 'chelsea', 'barcelona', 'madrid'];

const SWAPS: Record<string, string> = { 0: 'o', 1: 'l', 3: 'e', 4: 'a', 5: 's', 7: 't', '@': 'a', $: 's', '!': 'i' };
const letters = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z]/g, '');

/** Is it a common word with numbers or signs around it, a row of keys, or one character repeated? */
export function easyToGuess(pw: string): boolean {
  const low = pw.toLowerCase();
  if (/^(.)\1*$/.test(low)) return true;
  const plain = letters(low);
  // "P@ssw0rd!", "Pa$$w0rd1": with the swaps undone, with and without what follows the word.
  const swapped = [low, low.replace(/[^a-z]+$/, '')].map((x) => letters(x.replace(/[013457@$!]/g, (c) => SWAPS[c] ?? '')));
  return COMMON.includes(plain) || swapped.some((x) => COMMON.includes(x)) || new Set(plain).size < 3;
}

/** Whose password it is: their name and email address must not be in it. */
export interface About { email?: string | null; name?: string | null }

export function ownWords(about: About = {}): string[] {
  const parts = [String(about.email ?? '').split('@')[0], String(about.name ?? '')].join(' ').toLowerCase().split(/[^a-z0-9\u00c0-\u024f]+/);
  return [...new Set(parts.filter((p) => p.length >= 4))];
}

/** What is wrong with a new password, in words for the person, or null. */
export function passwordProblem(pw: string, about: About = {}): string | null {
  if (pw.length < MIN_LENGTH) return 'Use at least 8 characters.';
  if (pw.length > 72) return 'Use 72 characters or fewer.';
  if (!/[A-Z]/.test(pw) || !/[a-z]/.test(pw) || !/\d/.test(pw)) return 'Include a capital letter, a small letter and a number.';
  if (easyToGuess(pw)) return 'This password is too easy to guess. Try three or four words that don’t belong together.';
  const low = pw.toLowerCase();
  if (ownWords(about).some((w) => low.includes(w))) return 'Don’t use your name or your email address in your password.';
  return null;
}

/** The rules one by one, for the list that ticks them off while someone types. */
export function passwordChecks(pw: string, about: About = {}): { id: string; ok: boolean }[] {
  const low = pw.toLowerCase();
  return [
    { id: 'length', ok: pw.length >= MIN_LENGTH && pw.length <= 72 },
    { id: 'letters', ok: /[A-Z]/.test(pw) && /[a-z]/.test(pw) },
    { id: 'number', ok: /\d/.test(pw) },
    { id: 'guess', ok: pw.length > 0 && !easyToGuess(pw) && !ownWords(about).some((w) => low.includes(w)) },
  ];
}

/** 0 = not accepted, then 1 (fair) to 4 (very strong): longer counts most. */
export function passwordStrength(pw: string, about: About = {}): 0 | 1 | 2 | 3 | 4 {
  if (passwordProblem(pw, about)) return 0;
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((re) => re.test(pw)).length;
  const different = new Set(pw).size;
  if (pw.length >= 16 && different >= 10) return 4;
  if (pw.length >= 12 && different >= 8 && (kinds === 4 || pw.length >= 14)) return 3;
  if (pw.length >= 10 && different >= 6) return 2;
  return 1;
}
