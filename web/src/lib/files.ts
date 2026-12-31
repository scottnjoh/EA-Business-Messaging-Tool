import type { FileMeta } from './types';
import { decimal } from './i18n';

/** File rules shared by the screens; the database checks the same limits (..._files.sql). */
export const MAX_FILE_BYTES = 25 * 1024 * 1024;
/** A paying client whose files have no limit. (The company that runs EA Meet has no plan at all.) */
export const noLimit = (c?: { house: boolean; storageGb: number | null }) => !!c && !c.house && c.storageGb === null;
export const MAX_FILES_PER_MESSAGE = 10;
/** Room set aside for shared files on the server's disk (the Files screen shows how much is used). */
export const STORAGE_QUOTA_BYTES = 10 * 1024 ** 3;

/** Programs, scripts and installers are blocked (same list as the database). */
const BLOCKED = new Set(
  'exe msi msix msp com scr pif bat cmd ps1 psm1 vbs vbe js jse mjs wsf wsh hta cpl jar dll sys lnk reg app dmg pkg apk sh deb rpm html htm xhtml svg iso img'.split(' '),
);
const PREVIEW = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf']);

export const extension = (name: string) => (/\.([A-Za-z0-9]+)$/.exec(name)?.[1] ?? '').toLowerCase();

/** Why this file can't be shared, or null if it's fine. */
export function fileProblem(file: { name: string; size: number }): string | null {
  if (file.size === 0) return `${file.name} is empty.`;
  if (file.size > MAX_FILE_BYTES) return `${file.name} is over 25 MB.`;
  if (BLOCKED.has(extension(file.name))) return `${file.name}: programs and scripts can’t be shared.`;
  return null;
}

export type ViewerKind = 'image' | 'pdf' | 'audio' | 'video' | 'text' | 'docx' | 'sheet' | 'none';
const TEXT_EXT = new Set(['txt', 'md', 'csv', 'tsv', 'json', 'log', 'xml', 'yaml', 'yml', 'ini']);
const SHEET_EXT = new Set(['xlsx', 'xls', 'ods', 'xlsm']);

/** How the in-app viewer shows a file (by type, or by name when the type is unknown). */
export function viewerKind(f: Pick<FileMeta, 'name' | 'mime'>): ViewerKind {
  const ext = extension(f.name);
  const m = f.mime || '';
  if (PREVIEW.has(m) && m.startsWith('image/')) return 'image';
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'heic', 'heif'].includes(ext)) return 'image';
  if (m === 'application/pdf' || ext === 'pdf') return 'pdf';
  if (m.startsWith('audio/') || ['mp3', 'wav', 'ogg', 'm4a', 'aac', 'opus'].includes(ext)) return 'audio';
  if (m.startsWith('video/') || ['mp4', 'm4v', 'webm', 'mov'].includes(ext)) return 'video';
  if (ext === 'docx') return 'docx';
  if (SHEET_EXT.has(ext)) return 'sheet';
  if (m.startsWith('text/') || TEXT_EXT.has(ext)) return ext === 'csv' ? 'sheet' : 'text';
  return 'none';
}

/** Can the browser open it directly (signed link without "download")? Images and PDFs only. */
export const canPreview = (f: Pick<FileMeta, 'mime'>) => PREVIEW.has(f.mime);
export const isImage = (f: Pick<FileMeta, 'mime'>) => f.mime.startsWith('image/') && PREVIEW.has(f.mime);

export type FileGroup = 'docs' | 'images' | 'audio' | 'other';

/** The design's file badge: short label and colour (FC table in the design). */
export function fileBadge(f: Pick<FileMeta, 'name' | 'mime'>): { label: string; color: string; group: FileGroup } {
  const ext = extension(f.name);
  const m = f.mime;
  if (m === 'application/pdf' || ext === 'pdf') return { label: 'PDF', color: '#C2473B', group: 'docs' };
  if (['xls', 'xlsx', 'csv', 'ods', 'numbers'].includes(ext)) return { label: 'XLS', color: '#3F8F7A', group: 'docs' };
  if (['ppt', 'pptx', 'key', 'odp'].includes(ext)) return { label: 'PPT', color: '#D9594C', group: 'docs' };
  if (['doc', 'docx', 'txt', 'rtf', 'odt', 'md', 'pages'].includes(ext)) return { label: 'DOC', color: '#5B8BA8', group: 'docs' };
  if (m.startsWith('image/')) return { label: (ext || 'IMG').toUpperCase().slice(0, 4), color: '#E9A23B', group: 'images' };
  if (m.startsWith('audio/')) return { label: (ext || 'MP3').toUpperCase().slice(0, 4), color: '#B5677D', group: 'audio' };
  if (['fig', 'sketch', 'psd', 'ai'].includes(ext)) return { label: ext.toUpperCase(), color: '#8E6BB0', group: 'other' };
  return { label: (ext || 'FILE').toUpperCase().slice(0, 4), color: '#5C6370', group: 'other' };
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${Math.round(n / 1024)} KB`;
  if (n < 1024 ** 3) return `${decimal(n / 1024 ** 2)} MB`;
  return `${decimal(n / 1024 ** 3)} GB`;
}
