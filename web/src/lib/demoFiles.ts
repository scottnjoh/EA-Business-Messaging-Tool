import type { FileMeta } from './types';

/**
 * Demo file bytes, kept in this browser (IndexedDB, or memory where that's missing).
 * Seeded files have no bytes, so a small stand-in is made when one is opened.
 */
const mem = new Map<string, Blob>();
let dbp: Promise<IDBDatabase | null> | null = null;

function db(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  dbp ??= new Promise((resolve) => {
    const req = indexedDB.open('parley-demo-files', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('blobs');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
  return dbp;
}

export async function putBlob(id: string, blob: Blob): Promise<void> {
  mem.set(id, blob);
  const d = await db();
  if (!d) return;
  await new Promise<void>((resolve) => {
    const tx = d.transaction('blobs', 'readwrite');
    tx.objectStore('blobs').put(blob, id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

export async function getBlob(id: string): Promise<Blob | null> {
  if (mem.has(id)) return mem.get(id)!;
  const d = await db();
  if (!d) return null;
  return new Promise((resolve) => {
    const req = d.transaction('blobs').objectStore('blobs').get(id);
    req.onsuccess = () => resolve((req.result as Blob | undefined) ?? null);
    req.onerror = () => resolve(null);
  });
}

/** A one-page PDF with a title, so the demo's PDF preview has something to show. */
function tinyPdf(title: string): Blob {
  const text = title.replace(/[()\\]/g, '');
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    '',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  const stream = `BT /F1 28 Tf 72 700 Td (${text}) Tj /F1 14 Tf 0 -40 Td (EA Meet preview file) Tj ET`;
  objs[3] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new Blob([out], { type: 'application/pdf' });
}

/** A banner-like picture in the design's colours. */
async function tinyImage(title: string): Promise<Blob | null> {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 960;
  c.height = 540;
  const g = c.getContext('2d');
  if (!g) return null;
  const grad = g.createLinearGradient(0, 0, 960, 540);
  grad.addColorStop(0, '#FF9270');
  grad.addColorStop(1, '#C2410C');
  g.fillStyle = grad;
  g.fillRect(0, 0, 960, 540);
  g.fillStyle = '#FFEED0';
  g.font = 'bold 64px sans-serif';
  g.fillText('Launch day · March 18', 70, 290);
  g.font = '28px sans-serif';
  g.fillText(title, 70, 350);
  return new Promise((resolve) => c.toBlob((b) => resolve(b), 'image/png'));
}

/** The file's bytes, or a stand-in for seeded files. */
export async function blobFor(f: FileMeta): Promise<Blob> {
  const b = await getBlob(f.id);
  if (b) return b;
  if (f.mime === 'application/pdf') return tinyPdf(f.name);
  if (f.mime.startsWith('image/')) {
    const img = await tinyImage(f.name);
    if (img) return img;
  }
  return new Blob([`This is a sample file in the EA Meet preview: ${f.name}\n`], { type: 'text/plain' });
}
