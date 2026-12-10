import { Fragment, type ReactNode } from 'react';

/**
 * Renders a message body safely as React elements (never as HTML).
 * Supports the composer's formatting: **bold**, _italic_, `code`, ```code blocks```,
 * "- " bullet lines, http(s) links, and @mentions of people in the workspace.
 */
export function RichText({ text, names = [] }: { text: string; names?: string[] }) {
  const blocks: ReactNode[] = [];
  const parts = text.split(/```/);
  parts.forEach((part, i) => {
    if (i % 2 === 1) {
      blocks.push(<pre key={`c${i}`} className="mcode">{part.replace(/^\n|\n$/g, '')}</pre>);
      return;
    }
    const lines = part.split('\n');
    let list: string[] = [];
    const flush = (k: string) => {
      if (list.length) blocks.push(<ul key={k} className="mlist">{list.map((l, j) => <li key={j}>{inline(l, names)}</li>)}</ul>);
      list = [];
    };
    lines.forEach((line, j) => {
      const m = /^\s*[-•*]\s+(.*)$/.exec(line);
      if (m) {
        list.push(m[1]);
        return;
      }
      flush(`l${i}-${j}`);
      if (line.trim() || (j > 0 && j < lines.length - 1)) blocks.push(<Fragment key={`t${i}-${j}`}>{inline(line, names)}{j < lines.length - 1 ? <br /> : null}</Fragment>);
    });
    flush(`l${i}-end`);
  });
  return <>{blocks}</>;
}

/** Inline marks. Order matters: code first, so its contents stay literal. */
function inline(s: string, names: string[]): ReactNode[] {
  const firstNames = names.map((n) => n.split(' ')[0]).filter(Boolean);
  const mention = firstNames.length ? `@(?:${firstNames.map(escapeRe).join('|')})\\b` : '@(?!)';
  const re = new RegExp(`(\`[^\`]+\`)|(\\*\\*[^*]+\\*\\*)|(_[^_\\s][^_]*_)|(https?:\\/\\/[^\\s<]+[^\\s<.,!?)])|(${mention})`, 'g');
  const out: ReactNode[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  let k = 0;
  while ((m = re.exec(s))) {
    if (m.index > last) out.push(s.slice(last, m.index));
    const [tok] = m;
    if (m[1]) out.push(<code key={k++}>{tok.slice(1, -1)}</code>);
    else if (m[2]) out.push(<b key={k++}>{tok.slice(2, -2)}</b>);
    else if (m[3]) out.push(<i key={k++}>{tok.slice(1, -1)}</i>);
    else if (m[4]) out.push(<a key={k++} href={tok} target="_blank" rel="noopener noreferrer nofollow" className="mlink">{tok}</a>);
    else out.push(<span key={k++} className="mention">{tok}</span>);
    last = m.index + tok.length;
  }
  if (last < s.length) out.push(s.slice(last));
  return out;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
