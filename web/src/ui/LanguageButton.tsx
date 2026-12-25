import { lang, LANGUAGES, setLanguage } from '../lib/i18n';

/** Switches the website and the sign-in pages between English and French. Shows the other language's own name. */
export function LanguageButton({ className }: { className?: string }) {
  const other = LANGUAGES.find((l) => l.id !== lang)!;
  return <button type="button" className={className} lang={other.id} onClick={() => setLanguage(other.id)}>{other.name}</button>;
}
