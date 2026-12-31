import { useEffect, useRef, useState } from 'react';
import DOMPurify from 'dompurify';
import { extension, viewerKind, type ViewerKind } from '../../lib/files';
import type { FileMeta } from '../../lib/types';

/**
 * NEW: shows a file inside the app before anyone downloads it.
 * The file is fetched once as raw bytes and drawn here, never opened by the browser itself,
 * so nothing in it can run: PDFs are drawn page by page (pdf.js), Word files are turned
 * into cleaned HTML (mammoth + DOMPurify), spreadsheets into a plain table (SheetJS),
 * text as plain text. The viewer libraries load only when a file of that kind is opened.
 */
export function FileViewer({ f, url }: { f: FileMeta; url: string }) {
  const kind = viewerKind(f);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (kind === 'none') return;
    let live = true;
    fetch(url)
      .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status)))))
      // Keep the real type: uploads that can't run in a browser are stored as plain bytes.
      .then((b) => live && setBlob(new Blob([b], { type: realType(f, kind) })))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [url, kind, f]);

  if (kind === 'none') return <NoPreview text="This kind of file can’t be shown here. Download it to open it." />;
  if (failed) return <NoPreview text="Couldn’t load this file. Try again, or download it." />;
  if (!blob) return <p className="muted">Loading…</p>;
  switch (kind) {
    case 'image': return <ObjectUrl blob={blob}>{(u) => <Media kind="image" src={u} name={f.name} />}</ObjectUrl>;
    case 'audio': return <ObjectUrl blob={blob}>{(u) => <Media kind="audio" src={u} name={f.name} />}</ObjectUrl>;
    case 'video': return <ObjectUrl blob={blob}>{(u) => <Media kind="video" src={u} name={f.name} />}</ObjectUrl>;
    case 'pdf': return <PdfView blob={blob} />;
    case 'text': return <TextView blob={blob} />;
    case 'docx': return <DocxView blob={blob} />;
    case 'sheet': return <SheetView blob={blob} />;
  }
}

const TYPES: Record<string, string> = { mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', opus: 'audio/ogg', m4a: 'audio/mp4', aac: 'audio/aac', mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', heic: 'image/heic', heif: 'image/heif' };
function realType(f: FileMeta, kind: ViewerKind): string {
  if (f.mime && f.mime !== 'application/octet-stream') return f.mime;
  const known = TYPES[extension(f.name)]; // iPhones only play what says what it is
  if (known) return known;
  return kind === 'pdf' ? 'application/pdf' : kind === 'text' ? 'text/plain' : 'application/octet-stream';
}

/** Not every device knows every format (an iPhone video on Windows, for example): say so, instead of an empty black box. */
function Media({ kind, src, name }: { kind: 'image' | 'audio' | 'video'; src: string; name: string }) {
  const [bad, setBad] = useState(false);
  const [noPicture, setNoPicture] = useState(false);
  if (bad) return <NoPreview text="This device can’t open this format here. Download it to open it with another app." />;
  if (kind === 'image') return <img src={src} alt={name} onError={() => setBad(true)} />;
  if (kind === 'audio') return <audio src={src} controls className="pv-audio" aria-label={name} onError={() => setBad(true)} />;
  return (
    <>
      <video src={src} controls playsInline className="pv-video" aria-label={name} onError={() => setBad(true)} onLoadedMetadata={(e) => setNoPicture(!e.currentTarget.videoWidth)} />
      {noPicture ? <NoPreview text="Only the sound plays on this device. Download the video to see the picture." /> : null}
    </>
  );
}

function NoPreview({ text }: { text: string }) {
  return <p className="muted pv-none">{text}</p>;
}

function ObjectUrl({ blob, children }: { blob: Blob; children(url: string): React.ReactNode }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const u = URL.createObjectURL(blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);
  return url ? <>{children(url)}</> : null;
}

/** Each page drawn onto a canvas, sized to the viewer's width (so it fits phones too). */
function PdfView({ blob }: { blob: Blob }) {
  const box = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<'loading' | 'ok' | 'failed'>('loading');
  useEffect(() => {
    let cancelled = false;
    let destroy: (() => void) | undefined;
    (async () => {
      const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
      const worker = await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url');
      pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
      const task = pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) });
      destroy = () => void task.destroy();
      const doc = await task.promise;
      const host = box.current;
      if (cancelled || !host) return;
      const width = Math.max(240, host.clientWidth - 24);
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      setState('ok');
      for (let n = 1; n <= Math.min(doc.numPages, 200) && !cancelled; n++) {
        const page = await doc.getPage(n);
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: (width / base.width) * ratio });
        const canvas = document.createElement('canvas');
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        canvas.style.width = `${viewport.width / ratio}px`;
        canvas.setAttribute('aria-label', `Page ${n} of ${doc.numPages}`);
        host.append(canvas);
        await page.render({ canvas, canvasContext: canvas.getContext('2d')!, viewport }).promise;
      }
    })().catch(() => !cancelled && setState('failed'));
    return () => {
      cancelled = true;
      destroy?.();
    };
  }, [blob]);
  return (
    <div className="pv-scroll">
      {state === 'loading' ? <p className="muted pv-none">Opening PDF…</p> : state === 'failed' ? <NoPreview text="This PDF couldn’t be shown. Download it to open it." /> : null}
      {/* Pages are added here directly; React keeps no children in this box. */}
      <div className="pv-pdf" ref={box} />
    </div>
  );
}

function TextView({ blob }: { blob: Blob }) {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    // Very large text files are cut, so the phone doesn't freeze.
    void blob.slice(0, 1_000_000).text().then(setText);
  }, [blob]);
  return <div className="pv-scroll pv-paper"><pre className="pv-text">{text ?? 'Loading…'}</pre></div>;
}

function DocxView({ blob }: { blob: Blob }) {
  const [html, setHtml] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    (async () => {
      const mammoth = await import('mammoth/mammoth.browser.js');
      const out = await mammoth.convertToHtml({ arrayBuffer: await blob.arrayBuffer() });
      // Only plain formatting survives: no scripts, styles, forms or outside links to load.
      const clean = DOMPurify.sanitize(out.value, { FORBID_TAGS: ['style', 'form', 'input', 'iframe'], FORBID_ATTR: ['style'] });
      if (live) setHtml(clean);
    })().catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [blob]);
  if (failed) return <NoPreview text="This document couldn’t be shown. Download it to open it." />;
  if (html === null) return <p className="muted">Opening document…</p>;
  return <div className="pv-scroll pv-paper"><div className="pv-doc" dangerouslySetInnerHTML={{ __html: html }} /></div>;
}

type Sheet = { name: string; rows: string[][] };
function SheetView({ blob }: { blob: Blob }) {
  const [sheets, setSheets] = useState<Sheet[] | null>(null);
  const [at, setAt] = useState(0);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    (async () => {
      const XLSX = await import('xlsx');
      const wb = XLSX.read(await blob.arrayBuffer(), { type: 'array', dense: true });
      const list = wb.SheetNames.map((name) => ({
        name,
        // Shown as text in a plain table: formulas, macros and links are not run.
        rows: (XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name], { header: 1, raw: false, blankrows: false }) as unknown[][])
          .slice(0, 1000)
          .map((r) => Array.from(r, (c) => (c == null ? '' : String(c))).slice(0, 60)),
      }));
      if (live) setSheets(list);
    })().catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [blob]);
  if (failed) return <NoPreview text="This spreadsheet couldn’t be shown. Download it to open it." />;
  if (!sheets) return <p className="muted">Opening spreadsheet…</p>;
  const sheet = sheets[at];
  const cols = Math.max(0, ...sheet.rows.map((r) => r.length));
  return (
    <div className="pv-scroll pv-paper pv-sheet">
      {sheets.length > 1 ? (
        <div className="pv-tabs" role="tablist" aria-label="Sheets">
          {sheets.map((s, i) => (
            <button key={s.name} type="button" role="tab" aria-selected={i === at} className={i === at ? 'on' : ''} onClick={() => setAt(i)}>{s.name}</button>
          ))}
        </div>
      ) : null}
      <table>
        <tbody>
          {sheet.rows.map((r, i) => (
            <tr key={i}>{Array.from({ length: cols }, (_, j) => <td key={j}>{r[j] ?? ''}</td>)}</tr>
          ))}
        </tbody>
      </table>
      {!sheet.rows.length ? <p className="muted">This sheet is empty.</p> : null}
    </div>
  );
}
