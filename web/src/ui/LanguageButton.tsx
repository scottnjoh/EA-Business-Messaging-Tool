import { lang, LANGUAGES, setLanguage } from '../lib/i18n';

/** Switches the website and the sign-in pages between English and French. Shows the other language's own name. */
export function LanguageButton({ className }: { className?: string }) {
  const other = LANGUAGES.find((l) => l.id !== lang)!;
  return <button type="button" className={className} lang={other.id} onClick={() => setLanguage(other.id)}>{other.name}</button>;
}

/** The same choice on the website, with both languages in view. */
export function LanguageSwitch() {
  return (
    <span className="lang-sw" role="group" aria-label="Language">
      {[...LANGUAGES].reverse().map((l) => (
        <button key={l.id} type="button" lang={l.id} title={l.name} aria-pressed={l.id === lang} onClick={() => { if (l.id !== lang) setLanguage(l.id); }}>{l.id.toUpperCase()}<span className="sr-only"> {l.name}</span></button>
      ))}
    </span>
  );
}
