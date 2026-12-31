import { useEffect, useMemo, useRef, useState } from 'react';
import { lang } from '../lib/i18n';
import { reportProblem } from '../lib/problems';
import { Icon } from '../ui/Icon';
import type { IconName } from '../ui/iconPaths';

/**
 * The user manual, inside EA Meet: how things work, step by step, with pictures of the real
 * screens. The words are in src/manual/en.json and fr.json, the pictures in public/manual
 * (made by web/manual-pictures.cjs). docs/MANUAL.md says how to change it.
 */
export interface ManualChapter {
  id: string;
  icon: IconName;
  title: string;
  intro: string;
  /** What the numbers in the picture point at, or the steps to follow. */
  parts: { title?: string; pic?: string; phone?: boolean; alt?: string; steps?: string[]; points?: string[] }[];
  tip?: string;
}
type Texts = Record<string, ManualChapter[]>;
const load = (): Promise<{ default: { chapters: ManualChapter[] } }> => (lang === 'fr' ? import('../manual/fr.json') : import('../manual/en.json')) as Promise<{ default: { chapters: ManualChapter[] } }>;

/** "**word**" as bold: the names of buttons. */
function Words({ children }: { children: string }) {
  return <>{children.split(/\*\*(.+?)\*\*/g).map((t, i) => (i % 2 ? <b key={i}>{t}</b> : t))}</>;
}

/** Without accents or capitals, so "reunion" finds "Réunion". */
const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const allWords = (c: ManualChapter) => plain([c.title, c.intro, c.tip ?? '', ...c.parts.flatMap((p) => [p.title ?? '', ...(p.steps ?? []), ...(p.points ?? [])])].join(' '));

const cache: Texts = {};

export function ManualPage({ mobile = false, onBack }: { mobile?: boolean; onBack?(): void }) {
  const [chapters, setChapters] = useState<ManualChapter[] | null>(cache[lang] ?? null);
  const [failed, setFailed] = useState(false);
  const [id, setId] = useState<string | null>(null);
  const [find, setFind] = useState('');
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (chapters) return;
    let on = true;
    load().then((m) => { cache[lang] = m.default.chapters; if (on) setChapters(m.default.chapters); }, () => on && setFailed(true));
    return () => { on = false; };
  }, [chapters]);
  useEffect(() => { top.current?.scrollTo?.(0, 0); }, [id]);

  const found = useMemo(() => {
    const words = plain(find).split(/\s+/).filter(Boolean);
    return (chapters ?? []).filter((c) => { const t = allWords(c); return words.every((w) => t.includes(w)); });
  }, [chapters, find]);
  const open = chapters?.find((c) => c.id === id) ?? (mobile ? null : (chapters?.[0] ?? null));
  const at = open && chapters ? chapters.indexOf(open) : -1;
  const next = at >= 0 ? chapters?.[at + 1] : undefined;

  const list = (
    <nav className="man-list" aria-label="Chapters">
      <label className="man-find"><Icon name="search" size={16} /><input type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Search the manual" aria-label="Search the manual" /></label>
      {found.map((c) => (
        <button key={c.id} type="button" className={!mobile && open?.id === c.id ? 'on' : ''} aria-current={!mobile && open?.id === c.id ? 'page' : undefined} onClick={() => setId(c.id)}>
          <Icon name={c.icon} size={18} /><span>{c.title}</span>{mobile ? <Icon name="right" size={16} /> : null}
        </button>
      ))}
      {chapters && !found.length ? <p className="muted">Nothing found. Try another word, or ask with “Report a problem”.</p> : null}
      {failed ? <p className="form-err" role="alert">The manual could not be loaded. Check your internet connection and try again.</p> : null}
      <button type="button" className="man-report" onClick={() => reportProblem()}><Icon name="alert" size={18} /><span>Report a problem</span></button>
    </nav>
  );
  const chapter = open ? (
    <article className="man-page" key={open.id}>
      {mobile ? null : <h3>{open.title}</h3>}
      <p className="man-intro"><Words>{open.intro}</Words></p>
      {open.parts.map((p, i) => (
        <section key={i} className={p.phone ? 'with-phone' : ''}>
          {p.title ? <h4>{p.title}</h4> : null}
          {p.pic ? <img src={`./manual/${lang === 'fr' ? 'fr' : 'en'}/${p.pic}.webp`} alt={p.alt ?? ''} loading="lazy" className={p.phone ? 'is-phone' : ''} /> : null}
          <div>
            {p.steps ? <ol>{p.steps.map((s) => <li key={s}><Words>{s}</Words></li>)}</ol> : null}
            {p.points ? <ul>{p.points.map((s) => <li key={s}><Words>{s}</Words></li>)}</ul> : null}
          </div>
        </section>
      ))}
      {open.tip ? <p className="man-tip"><Icon name="info" size={17} /><span><Words>{open.tip}</Words></span></p> : null}
      <footer>
        <button type="button" className="btn btn-ghost" onClick={() => reportProblem()}><Icon name="alert" size={16} />Report a problem</button>
        {next ? <button type="button" className="btn btn-primary" onClick={() => setId(next.id)}><span>Next: {next.title}</span><Icon name="right" size={16} /></button> : null}
      </footer>
    </article>
  ) : null;

  if (mobile) {
    return (
      <div className="mob-settings manual" ref={top}>
        <div className="mh2">
          <button type="button" className="round" onClick={() => (open ? setId(null) : onBack?.())} aria-label={open ? 'Back to the chapters' : 'Back'}><Icon name="left" /></button>
          <h1 style={open ? { fontSize: 22 } : undefined}>{open ? open.title : 'User manual'}</h1>
        </div>
        {open ? chapter : list}
      </div>
    );
  }
  return (
    <main className="main manual">
      <div className="top"><div><h2><Icon name="help" size={20} />User manual</h2><div className="sub">How EA Meet works, step by step</div></div></div>
      <div className="man-wrap">{list}<div className="man-scroll" ref={top}>{chapter}</div></div>
    </main>
  );
}
