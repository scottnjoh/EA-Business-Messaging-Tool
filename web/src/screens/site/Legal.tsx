import { Fragment, useEffect, useState, type ReactNode } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { lang } from '../../lib/i18n';
import { BLANKS, DETAILS, isPublished, missing, valueOf, type Blank } from '../../legal/details';
import { SECURITY_DATE } from '../../legal/security';
import type { Block, LegalText, LegalTexts } from '../../legal/types';
import { legalVisible } from '../../legal/visible';
import { SiteLayout, useContact, useTitle } from './SiteLayout';

/**
 * NEW (not in the design): the Terms and Privacy pages. The texts are in src/legal, one file per
 * language. On the real website they stay hidden until they are finished and approved (details.ts).
 * The Security page (src/legal/security.ts) looks the same and is always shown.
 */

const VERSION = '[[updated]]';

function Words({ text }: { text: string }) {
  const contact = useContact();
  return text.split(/(\*\*.+?\*\*|\[\[\w+\]\]|\[[^[\]]+\]\(https:[^)]+\))/).map((x, i): ReactNode => {
    if (x.startsWith('**')) return <b key={i}>{x.slice(2, -2)}</b>;
    const out = /^\[(.+)\]\((https:.+)\)$/.exec(x);
    if (out) return <a key={i} className="site-a" href={out[2]} target="_blank" rel="noopener noreferrer">{out[1]}</a>;
    if (!x.startsWith('[[')) return <Fragment key={i}>{x}</Fragment>;
    const key = x.slice(2, -2);
    if (key === 'contact') return <a key={i} className="site-a" href={`mailto:${contact}`}>{contact}</a>;
    if (key === 'terms') return <Link key={i} className="site-a" to="/terms">terms of service</Link>;
    if (key === 'privacy') return <Link key={i} className="site-a" to="/privacy">privacy notice</Link>;
    const value = valueOf(DETAILS, key as Blank, lang);
    return value ? <Fragment key={i}>{value}</Fragment> : <mark key={i}>[{BLANKS[key as Blank][lang]}]</mark>;
  });
}

const Rows = ({ rows }: { rows: [string, string][] }) => <dl>{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd><Words text={v} /></dd></div>)}</dl>;

function Part({ block }: { block: Block }) {
  if (typeof block === 'string') return <p><Words text={block} /></p>;
  if ('list' in block) return <ul>{block.list.map((x) => <li key={x}><Words text={x} /></li>)}</ul>;
  if ('steps' in block) return <ol>{block.steps.map((x) => <li key={x}><Words text={x} /></li>)}</ol>;
  if ('rows' in block) return <Rows rows={block.rows} />;
  return block.cards.map((c) => <Fragment key={c.h}><h3>{c.h}</h3><Rows rows={c.rows} /></Fragment>);
}

const TITLES = { terms: 'Terms', privacy: 'Privacy', security: 'Security' };
const load = async (which: keyof LegalTexts | 'security') => which === 'security' ? (await import('../../legal/security'))[lang] : (await (lang === 'fr' ? import('../../legal/fr') : import('../../legal/en'))).default[which];

export function LegalPage({ which }: { which: keyof LegalTexts | 'security' }) {
  const legal = which !== 'security';
  const [text, setText] = useState<LegalText | null>(null);
  const [failed, setFailed] = useState(false);
  useTitle(`${TITLES[which]} · EA Meet`);
  useEffect(() => {
    let live = true;
    setText(null);
    load(which).then((t) => live && setText(t), () => live && setFailed(true));
    return () => { live = false; };
  }, [which]);
  if (legal && !legalVisible()) return <Navigate to="/home" replace />;
  const blanks = missing(DETAILS).length;
  const go = (i: number) => {
    const at = document.getElementById(`s${i + 1}`);
    at?.scrollIntoView();
    at?.focus({ preventScroll: true });
  };
  return (
    <SiteLayout>
      <div className="site-in home">
        {!text ? <p role="status" className="page-h">{failed ? 'This page can’t be shown right now. Reload it to try again.' : 'Loading…'}</p> : (
          <>
            <div className="page-h">
              {!legal || isPublished(DETAILS) ? null : <p className="legal-draft"><b>Draft, not in force.</b> {blanks} details still to fill in, marked in yellow. A lawyer has to check this text first.</p>}
              <h1>{text.title}</h1>
              <p className="lead">{text.lead}</p>
              <p className="legal-v"><span>Version: {legal ? <Words text={VERSION} /> : SECURITY_DATE[lang]}</span> <button type="button" className="site-a" onClick={() => window.print()}>Print or save as PDF</button></p>
            </div>
            <div className="legal">
              <nav aria-label="On this page"><ol>{text.sections.map((s, i) => <li key={s.h}><button type="button" onClick={() => go(i)}><span>{i + 1}</span>{s.h}</button></li>)}</ol></nav>
              <div>
                {text.sections.map((s, i) => (
                  <section key={s.h} aria-labelledby={`s${i + 1}`}>
                    <h2 id={`s${i + 1}`} tabIndex={-1}><span>{i + 1}</span> {s.h}</h2>
                    {s.body.map((b, j) => <Part key={j} block={b} />)}
                  </section>
                ))}
              </div>
            </div>
          </>
        )}
      </div>
    </SiteLayout>
  );
}

/** Points to both pages where someone first gives their details. Nothing until they are in force. */
export function LegalLine() {
  if (!legalVisible()) return null;
  return <p className="hint legal-line">Read our <Link className="link" to="/terms">terms</Link> and how we use <Link className="link" to="/privacy">your information</Link>.</p>;
}
