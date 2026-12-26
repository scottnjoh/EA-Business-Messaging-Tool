import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent } from 'react';
import { FileViewer } from './FileViewer';
import { useAuth } from '../../lib/auth';
import { useChat } from '../../lib/chat';
import { saveWithDialog } from '../../lib/desktop';
import { conversationTitle, daysAgo, timeLabel } from '../../lib/chatRules';
import {
  MAX_FILES_PER_MESSAGE, STORAGE_QUOTA_BYTES, fileBadge, fileProblem, formatBytes, isImage, noLimit, type FileGroup,
} from '../../lib/files';
import type { Conversation, FileMeta } from '../../lib/types';
import { Avatar } from '../../ui/Avatar';
import { Icon } from '../../ui/Icon';
import { locale } from '../../lib/i18n';

// ---------------------------------------------------------------- shared pieces

/** The design's coloured file badge (".ficon"). */
export function FileIcon({ f }: { f: Pick<FileMeta, 'name' | 'mime'> }) {
  const b = fileBadge(f);
  return <span className="ficon" style={{ background: b.color }} aria-hidden="true">{b.label}</span>;
}

/** Links to files expire, so keep each for a few minutes and fetch again after. */
const urlCache = new Map<string, { url: string; until: number }>();
export function useFileUrl(f: FileMeta | null, inline = true): string | null {
  const chat = useChat();
  const key = f ? `${f.id}:${inline}` : '';
  const [url, setUrl] = useState<string | null>(() => (key && (urlCache.get(key)?.until ?? 0) > Date.now() ? urlCache.get(key)!.url : null));
  useEffect(() => {
    if (!f) return;
    const hit = urlCache.get(key);
    if (hit && hit.until > Date.now()) return setUrl(hit.url);
    let live = true;
    chat.fileUrl(f.id, inline).then(
      (u) => {
        urlCache.set(key, { url: u, until: Date.now() + 4 * 60_000 });
        if (live) setUrl(u);
      },
      () => live && setUrl(null),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return url;
}

/** Save a file to the device. Everything downloads as a file and never runs in the page. */
export function useDownload() {
  const chat = useChat();
  return useCallback(
    async (f: FileMeta) => {
      try {
        const url = await chat.fileUrl(f.id, false);
        // Desktop app: the Windows "Save as" dialog. Browsers download as usual.
        if (await saveWithDialog(url, f.name)) return;
        const a = document.createElement('a');
        a.href = url;
        a.download = f.name;
        a.rel = 'noopener';
        document.body.appendChild(a);
        a.click();
        a.remove();
      } catch {
        /* the toast shows storage errors */
      }
    },
    [chat],
  );
}

/** "Today, 9:12" style. */
export function fileWhen(iso: string): string {
  const ago = daysAgo(iso);
  if (ago === 0) return `Today, ${timeLabel(iso)}`;
  if (ago === 1) return 'Yesterday';
  return new Date(iso).toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short' });
}

/** Where a file was shared, as the sidebar names it. */
export function useSharedIn() {
  const chat = useChat();
  const { me, people } = useAuth();
  return (conversationId: string) => {
    const c = chat.conversations.find((x) => x.id === conversationId);
    if (!c) return '';
    const t = conversationTitle(c, me?.id ?? '', people);
    return c.kind === 'channel' ? `#${t}` : t;
  };
}

/** NEW: who may delete a shared file (whoever shared it, or an admin of its group or channel), and doing it. */
export function useFileDelete() {
  const chat = useChat();
  const { me } = useAuth();
  const can = (f: FileMeta) => {
    if (!me) return false;
    if (f.uploaderId === me.id) return true;
    const c = chat.conversations.find((x) => x.id === f.conversationId);
    return !!c && c.kind !== 'dm' && (c.roles[me.id] === 'admin' || me.role === 'admin');
  };
  const remove = async (f: FileMeta) => {
    if (!window.confirm(`Delete ${f.name} for everyone? This can’t be undone.`)) return false;
    try {
      await chat.removeFile(f.id);
      return true;
    } catch {
      return false; // the error is shown as a toast
    }
  };
  return { can, remove };
}

/** NEW: full-size preview of any file (see FileViewer), in the design's modal style. */
export function FilePreview({ f, onClose }: { f: FileMeta; onClose(): void }) {
  // The bytes are fetched and drawn by FileViewer, so every kind of file uses the same link.
  const url = useFileUrl(f, false);
  const download = useDownload();
  const del = useFileDelete();
  const { people } = useAuth();
  const sharedIn = useSharedIn();
  const owner = people.find((p) => p.id === f.uploaderId);
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => close.current?.focus(), []);
  return (
    <div className="overlay" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && onClose()} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <div className="modal preview-modal" role="dialog" aria-modal="true" aria-label={`Preview of ${f.name}`}>
        <div className="pv-head">
          <FileIcon f={f} />
          <div><b>{f.name}</b><small>{formatBytes(f.size)} · {owner?.fullName.split(' ')[0] ?? 'Someone'} · {sharedIn(f.conversationId)}</small></div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => void download(f)}><Icon name="download" size={15} /><span>Download</span></button>
          {del.can(f) ? <button type="button" className="icon-btn" onClick={() => void del.remove(f).then((ok) => ok && onClose())} aria-label={`Delete ${f.name}`} title="Delete"><Icon name="trash" /></button> : null}
          <button type="button" className="icon-btn" ref={close} onClick={onClose} aria-label="Close preview"><Icon name="x" /></button>
        </div>
        <div className="pv-body">
          {!url ? <p className="muted">Loading…</p> : <FileViewer f={f} url={url} />}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- attachments on messages

/** Files on a message: images as pictures, everything else as the design's file card. */
export function Attachments({ files, mobile = false }: { files: FileMeta[]; mobile?: boolean }) {
  const [preview, setPreview] = useState<FileMeta | null>(null);
  const download = useDownload();
  if (!files.length) return null;
  return (
    <div className="atts">
      {files.map((f) =>
        isImage(f) ? (
          <ImageThumb key={f.id} f={f} onOpen={() => setPreview(f)} />
        ) : (
          <div className={mobile ? 'mfile' : 'file'} key={f.id}>
            <FileIcon f={f} />
            <div className="fmeta"><b>{f.name}</b><small>{formatBytes(f.size)}</small></div>
            <button type="button" className="icon-btn" onClick={() => setPreview(f)} aria-label={`Preview ${f.name}`}><Icon name="eye" /></button>
            <button type="button" className="icon-btn" style={{ margin: 0 }} onClick={() => void download(f)} aria-label={`Download ${f.name}`}><Icon name="download" /></button>
          </div>
        ),
      )}
      {preview ? <FilePreview f={preview} onClose={() => setPreview(null)} /> : null}
    </div>
  );
}

function ImageThumb({ f, onOpen }: { f: FileMeta; onOpen(): void }) {
  const url = useFileUrl(f, true);
  return (
    <button type="button" className="img-att" onClick={onOpen} aria-label={`Open image ${f.name}`}>
      {url ? <img src={url} alt="" /> : <span className="img-ph"><Icon name="eye" /></span>}
      <span className="img-cap">{f.name} · {formatBytes(f.size)}</span>
    </button>
  );
}

// ---------------------------------------------------------------- uploading

export interface Upload {
  key: string;
  name: string;
  size: number;
  mime: string;
  progress: number;
  meta?: FileMeta;
  error?: string;
}

/** Upload state for a composer: pick files, watch progress, then send the ready ones. */
export function useUploads(conversationId: string | null) {
  const chat = useChat();
  const [uploads, setUploads] = useState<Upload[]>([]);
  const patch = (key: string, p: Partial<Upload>) => setUploads((list) => list.map((u) => (u.key === key ? { ...u, ...p } : u)));

  const add = (files: FileList | File[]) => {
    const list = Array.from(files);
    const room = MAX_FILES_PER_MESSAGE - uploads.filter((u) => !u.error).length;
    list.forEach((file, i) => {
      const key = `${Date.now()}-${i}-${file.name}`;
      const problem = i >= room ? `Up to ${MAX_FILES_PER_MESSAGE} files per message.` : fileProblem(file);
      setUploads((u) => [...u, { key, name: file.name, size: file.size, mime: file.type, progress: 0, error: problem ?? undefined }]);
      if (problem || !conversationId) return;
      chat.uploadFile(file, (p) => patch(key, { progress: p }), conversationId).then(
        (meta) => patch(key, { meta, progress: 1 }),
        (e: unknown) => patch(key, { error: e instanceof Error ? e.message : 'Upload failed.' }),
      );
    });
  };

  return {
    uploads,
    add,
    remove: (key: string) => setUploads((u) => u.filter((x) => x.key !== key)),
    clear: () => setUploads([]),
    readyIds: uploads.filter((u) => u.meta).map((u) => u.meta!.id),
    busy: uploads.some((u) => !u.meta && !u.error),
  };
}

/** Files waiting to be sent, in the design's upload-card style (".up" with ".prog"). */
export function UploadList({ uploads, onRemove }: { uploads: Upload[]; onRemove(key: string): void }) {
  if (!uploads.length) return null;
  return (
    <div className="ups-row" aria-label="Attachments" role="list">
      {uploads.map((u) => (
        <div className={`up ${u.error ? 'bad' : ''}`} key={u.key} role="listitem">
          <FileIcon f={{ name: u.name, mime: u.mime }} />
          <div className="meta">
            <b>{u.name} <span>{u.error ? 'Not sent' : u.meta ? formatBytes(u.size) : `${Math.round(u.progress * 100)}%`}</span></b>
            {u.error ? <small className="up-err">{u.error}</small> : <div className="prog" aria-hidden="true"><i style={{ width: `${Math.max(4, u.progress * 100)}%` }} /></div>}
          </div>
          <button type="button" className="icon-btn" onClick={() => onRemove(u.key)} aria-label={`Remove ${u.name}`}><Icon name="x" size={14} /></button>
        </div>
      ))}
    </div>
  );
}

/** Make an element a drop target for files. */
export function useFileDrop(onFiles: (files: FileList) => void, enabled = true) {
  const [over, setOver] = useState(false);
  const has = (e: DragEvent) => enabled && Array.from(e.dataTransfer.types).includes('Files');
  return {
    over,
    props: {
      onDragOver: (e: DragEvent) => {
        if (!has(e)) return;
        e.preventDefault();
        setOver(true);
      },
      onDragLeave: () => setOver(false),
      onDrop: (e: DragEvent) => {
        setOver(false);
        if (!has(e)) return;
        e.preventDefault();
        if (e.dataTransfer.files.length) onFiles(e.dataTransfer.files);
      },
    },
  };
}

// ---------------------------------------------------------------- "Shared files" in the details panel

export function SharedFiles({ c }: { c: Conversation }) {
  const chat = useChat();
  const { people } = useAuth();
  const [preview, setPreview] = useState<FileMeta | null>(null);
  const files = useMemo(
    () => (chat.messages[c.id] ?? []).filter((m) => !m.deletedAt).flatMap((m) => m.files).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [chat.messages, c.id],
  );
  return (
    <div className="rsec">
      <h5>Shared files{files.length ? ` · ${files.length}` : ''}</h5>
      {!c.allowFiles ? <p className="about muted">File sharing is turned off here.</p> : null}
      {c.allowFiles && !files.length ? <p className="about muted">No files yet. Use the paperclip to share one.</p> : null}
      {files.slice(0, 6).map((f) => (
        <button type="button" className="rfile" key={f.id} onClick={() => setPreview(f)} aria-label={`Preview ${f.name}`}>
          <FileIcon f={f} />
          <div><b>{f.name}</b><small>{formatBytes(f.size)} · {people.find((p) => p.id === f.uploaderId)?.fullName.split(' ')[0] ?? ''}</small></div>
        </button>
      ))}
      {preview ? <FilePreview f={preview} onClose={() => setPreview(null)} /> : null}
    </div>
  );
}

// ---------------------------------------------------------------- Files page (d-files / m-files)

type Tab = 'all' | 'docs' | 'images' | 'audio' | 'shared' | 'starred';
const TABS: [Tab, string][] = [['all', 'All files'], ['docs', 'Documents'], ['images', 'Images'], ['audio', 'Audio'], ['shared', 'Shared with me'], ['starred', 'Starred']];
const GROUP_COLORS: Record<FileGroup, string> = { docs: '#D9594C', images: '#E8877C', audio: '#E9A23B', other: '#F5F3EF' };

/** Starred files are a personal list kept on this device. */
function useStars(userId: string) {
  const key = `parley.stars.${userId}`;
  const [stars, setStars] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(key) ?? '[]') as string[];
    } catch {
      return [];
    }
  });
  const toggle = (id: string) => {
    const next = stars.includes(id) ? stars.filter((x) => x !== id) : [...stars, id];
    setStars(next);
    localStorage.setItem(key, JSON.stringify(next));
  };
  return { stars, toggle };
}

/** Everything the Files screens need: the list, filters, uploads and storage. */
function useFilesData() {
  const chat = useChat();
  const { me } = useAuth();
  const [files, setFiles] = useState<FileMeta[] | null>(null);
  const [used, setUsed] = useState(0);
  // Reload when messages change (a new file was shared or a message deleted).
  useEffect(() => {
    let live = true;
    void Promise.all([chat.listFiles(), chat.storageUsed()]).then(([f, u]) => {
      if (!live) return;
      setFiles(f);
      setUsed(u);
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chat.messages]);
  const stars = useStars(me?.id ?? '');
  const byGroup = (g: FileGroup) => (files ?? []).filter((f) => fileBadge(f).group === g);
  return { files, used, stars, byGroup, meId: me?.id ?? '' };
}

function filterFiles(files: FileMeta[], tab: Tab, q: string, meId: string, stars: string[]) {
  const term = q.trim().toLowerCase();
  return files.filter((f) => {
    const g = fileBadge(f).group;
    if (tab === 'docs' && g !== 'docs') return false;
    if (tab === 'images' && g !== 'images') return false;
    if (tab === 'audio' && g !== 'audio') return false;
    if (tab === 'shared' && f.uploaderId === meId) return false;
    if (tab === 'starred' && !stars.includes(f.id)) return false;
    return !term || f.name.toLowerCase().includes(term);
  });
}

/** Where page uploads go: pick a conversation; the files are posted there as a message. */
function useShareTarget() {
  const chat = useChat();
  const options = chat.conversations.filter((c) => c.allowFiles);
  const [target, setTarget] = useState<string>(() => chat.activeId ?? options.find((c) => c.name === 'general')?.id ?? options[0]?.id ?? '');
  return { options, target: options.some((c) => c.id === target) ? target : (options[0]?.id ?? ''), setTarget };
}

/** Upload from the Files page: upload each file, then post them in the chosen conversation. */
function usePageUpload(target: string) {
  const chat = useChat();
  const up = useUploads(target || null);
  const sentFor = useRef('');
  // When every file in the batch has finished, send them as one message.
  useEffect(() => {
    const ready = up.readyIds;
    if (!ready.length || up.busy) return;
    const sig = ready.join(',');
    if (sentFor.current === sig) return;
    sentFor.current = sig;
    chat.send('', null, ready, target).then(up.clear, () => {
      /* the toast shows what went wrong */
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [up.readyIds.join(','), up.busy]);
  return up;
}

function ShareSelect({ options, target, setTarget, id }: { options: Conversation[]; target: string; setTarget(v: string): void; id: string }) {
  const sharedIn = useSharedIn();
  return (
    <label className="share-to" htmlFor={id}>
      Share in
      <select id={id} value={target} onChange={(e) => setTarget(e.target.value)}>
        {options.map((c) => <option key={c.id} value={c.id}>{sharedIn(c.id)}</option>)}
      </select>
    </label>
  );
}

/** The design's desktop Files screen (d-files): tabs, drop zone, table, details panel. */
export function FilesPage({ onOpenConversation }: { onOpenConversation(id: string): void }) {
  const { files, used, stars, byGroup, meId } = useFilesData();
  const { people } = useAuth();
  const chat = useChat();
  const sharedIn = useSharedIn();
  const download = useDownload();
  const del = useFileDelete();
  const [tab, setTab] = useState<Tab>('all');
  const [q, setQ] = useState('');
  const [selId, setSelId] = useState<string | null>(null);
  const [preview, setPreview] = useState<FileMeta | null>(null);
  const share = useShareTarget();
  const up = usePageUpload(share.target);
  const input = useRef<HTMLInputElement>(null);
  const drop = useFileDrop((f) => up.add(f), !!share.target);

  const shown = filterFiles(files ?? [], tab, q, meId, stars.stars);
  const sel = (files ?? []).find((f) => f.id === selId) ?? shown[0] ?? null;

  return (
    <>
      <main className="main files-page" aria-label="Files">
        <div className="top">
          <div><h2><Icon name="folder" size={20} />Files</h2><div className="sub">Shared across channels, groups and calls</div></div>
          <div className="sp" />
          <label className="inp files-search"><Icon name="search" size={16} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search files" aria-label="Search files" /></label>
          <button type="button" className="btn btn-primary" onClick={() => input.current?.click()} disabled={!share.target}><Icon name="upload" size={16} />Upload</button>
          <input ref={input} type="file" multiple hidden onChange={(e) => { if (e.target.files) up.add(e.target.files); e.target.value = ''; }} />
        </div>
        <div className="ftabs" role="tablist" aria-label="Filter files">
          {TABS.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}
        </div>
        <div className={`drop ${drop.over ? 'over' : ''}`} {...drop.props}>
          <span className="big"><Icon name="upload" /></span>
          <div>
            <b>Drop files to share instantly</b>
            <p>Up to 25 MB per file · images, documents, audio and more</p>
            {share.options.length ? <ShareSelect id="files-share-to" {...share} /> : null}
          </div>
          {up.uploads.length ? <div className="ups"><UploadList uploads={up.uploads} onRemove={up.remove} /></div> : null}
        </div>
        <div className="ftable">
          <table>
            <thead><tr><th>Name</th><th>Shared in</th><th>Owner</th><th>Size</th><th>Modified</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {shown.map((f) => {
                const o = people.find((p) => p.id === f.uploaderId);
                return (
                  <tr key={f.id} className={sel?.id === f.id ? 'sel' : ''} onClick={() => setSelId(f.id)}>
                    <td>
                      <button type="button" className="fname" onClick={() => setSelId(f.id)} onDoubleClick={() => setPreview(f)} aria-label={`${f.name}, select`}>
                        <FileIcon f={f} />{f.name}{stars.stars.includes(f.id) ? <span className="star" aria-label="Starred">★</span> : null}
                      </button>
                    </td>
                    <td><span className="tagc">{sharedIn(f.conversationId)}</span></td>
                    <td><div className="owner">{o ? <Avatar person={o} size={24} /> : null}{o?.fullName.split(' ')[0] ?? ''}</div></td>
                    <td>{formatBytes(f.size)}</td>
                    <td>{fileWhen(f.createdAt)}</td>
                    <td className="fact">
                      <button type="button" className="icon-btn" onClick={(e) => { e.stopPropagation(); void download(f); }} aria-label={`Download ${f.name}`}><Icon name="download" /></button>
                      {del.can(f) ? <button type="button" className="icon-btn" onClick={(e) => { e.stopPropagation(); void del.remove(f); }} aria-label={`Delete ${f.name}`} title="Delete"><Icon name="trash" /></button> : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {files === null ? <p className="muted pad">Loading…</p> : !shown.length ? <p className="muted pad">{q || tab !== 'all' ? 'No files match.' : 'No files yet. Drop one above to share it.'}</p> : null}
        </div>
      </main>
      <aside className="right files-right" aria-label="File details">
        <div className="rh">Details</div>
        <div className="pp-scroll">
          {sel ? (
            <>
              <div className="prev" style={{ marginTop: 16 }}>
                <FileThumb f={sel} onOpen={() => setPreview(sel)} />
                <div style={{ padding: '12px 14px' }}>
                  <b className="prev-name">{sel.name}</b>
                  <div className="prev-sub">{fileBadge(sel).label} · {formatBytes(sel.size)}</div>
                  <div className="prev-btns">
                    <button type="button" className="btn btn-primary" style={{ flex: 1 }} onClick={() => { onOpenConversation(sel.conversationId); if (sel.messageId) chat.open(sel.conversationId, sel.messageId); }}><Icon name="send" size={15} />Show in chat</button>
                    <button type="button" className="btn btn-ghost" onClick={() => void download(sel)} aria-label="Download"><Icon name="download" size={15} /></button>
                    {del.can(sel) ? <button type="button" className="btn btn-ghost" onClick={() => void del.remove(sel)} aria-label={`Delete ${sel.name}`} title="Delete"><Icon name="trash" size={15} /></button> : null}
                    <button type="button" className={`btn btn-ghost ${stars.stars.includes(sel.id) ? 'on' : ''}`} onClick={() => stars.toggle(sel.id)} aria-pressed={stars.stars.includes(sel.id)} aria-label="Star">{stars.stars.includes(sel.id) ? '★' : '☆'}</button>
                  </div>
                </div>
              </div>
              <Access f={sel} />
            </>
          ) : (
            <p className="muted pad">Select a file to see its details.</p>
          )}
          <Storage used={used} byGroup={byGroup} className="store" style={{ marginTop: 0 }} label="Workspace storage" />
        </div>
      </aside>
      {preview ? <FilePreview f={preview} onClose={() => setPreview(null)} /> : null}
    </>
  );
}

/** Preview area in the details panel: the picture for images, the design's page sketch otherwise. */
function FileThumb({ f, onOpen }: { f: FileMeta; onOpen(): void }) {
  const url = useFileUrl(isImage(f) ? f : null, true);
  return (
    <button type="button" className="pg" onClick={onOpen} aria-label={`Preview ${f.name}`}>
      {url ? <img src={url} alt="" /> : <div className="sheet"><i className="h" /><i /><i style={{ width: '80%' }} /><i /><i style={{ width: '60%' }} /><i /><i style={{ width: '70%' }} /></div>}
    </button>
  );
}

/** Who can open the file: the members of the conversation it was shared in. */
function Access({ f }: { f: FileMeta }) {
  const chat = useChat();
  const { people } = useAuth();
  const c = chat.conversations.find((x) => x.id === f.conversationId);
  const members = people.filter((p) => c?.memberIds.includes(p.id)).sort((a, b) => Number(b.id === f.uploaderId) - Number(a.id === f.uploaderId));
  return (
    <div className="rsec" style={{ border: 0 }}>
      <h5>Access · {members.length}</h5>
      {members.slice(0, 6).map((p) => (
        <div className="mem" key={p.id}>
          <Avatar person={p} size={28} />
          <div><b>{p.fullName}</b></div>
          <span className="tag" style={{ color: 'var(--brown-3)', background: 'none' }}>{p.id === f.uploaderId ? 'Owner' : 'Can view'}</span>
        </div>
      ))}
      {members.length > 6 ? <p className="about muted">and {members.length - 6} more</p> : null}
    </div>
  );
}

function Storage({ used, byGroup, className, style, label }: { used: number; byGroup(g: FileGroup): FileMeta[]; className: string; style?: CSSProperties; label: string }) {
  const sum = (g: FileGroup) => byGroup(g).reduce((n, f) => n + f.size, 0);
  const { workspace } = useAuth();
  const quota = workspace?.company?.storageGb ? workspace.company.storageGb * 1024 ** 3 : STORAGE_QUOTA_BYTES;
  const free = noLimit(workspace?.company);
  const pct = (n: number) => `${Math.min(100, (n / (free ? Math.max(used, 1) : quota)) * 100).toFixed(2)}%`; // no limit: the bar shows the kinds of files
  return (
    <div className={className} style={style}>
      <small>{label}</small>
      <div><b>{formatBytes(used)}</b> <small>{free ? 'no limit' : <>of {formatBytes(quota)}</>}</small></div>
      <div className="sbar" role="img" aria-label={free ? `${formatBytes(used)} used, no limit` : `${formatBytes(used)} of ${formatBytes(quota)} used`}>
        {(['docs', 'images', 'audio', 'other'] as FileGroup[]).map((g) => {
          const n = sum(g);
          return n ? <i key={g} style={{ width: `max(${pct(n)}, 4px)`, background: GROUP_COLORS[g] }} /> : null;
        })}
      </div>
      <small>Docs · Images · Audio · Other</small>
    </div>
  );
}

/** The design's mobile Files screen (m-files). */
export function MobileFiles() {
  const { files, used, stars, byGroup, meId } = useFilesData();
  const { people } = useAuth();
  const sharedIn = useSharedIn();
  const download = useDownload();
  const del = useFileDelete();
  const [tab, setTab] = useState<Tab>('all');
  const [preview, setPreview] = useState<FileMeta | null>(null);
  const share = useShareTarget();
  const up = usePageUpload(share.target);
  const input = useRef<HTMLInputElement>(null);
  const shown = filterFiles(files ?? [], tab, '', meId, stars.stars);
  const cats: [Tab | 'other', string, FileGroup, string][] = [['docs', 'Documents', 'docs', 'DOC'], ['images', 'Images', 'images', 'PNG'], ['audio', 'Audio', 'audio', 'MP3'], ['other', 'Other', 'other', 'ZIP']];
  const badge: Record<string, { name: string; mime: string }> = { DOC: { name: 'a.docx', mime: '' }, PNG: { name: 'a.png', mime: 'image/png' }, MP3: { name: 'a.mp3', mime: 'audio/mpeg' }, ZIP: { name: 'a.zip', mime: '' } };

  return (
    <div className="mob-files">
      <div className="mh2">
        <h1>Files</h1>
        <button type="button" className="round acc" onClick={() => input.current?.click()} aria-label="Upload files" disabled={!share.target}><Icon name="upload" /></button>
        <input ref={input} type="file" multiple hidden onChange={(e) => { if (e.target.files) up.add(e.target.files); e.target.value = ''; }} />
      </div>
      <div className="mob-scroll">
        <Storage used={used} byGroup={byGroup} className="mstore" label="Workspace storage" />
        <div className="cats">
          {cats.map(([k, l, g, b]) => (
            <button type="button" key={l} className={`cat ${tab === k ? 'on' : ''}`} onClick={() => setTab(tab === k || k === 'other' ? 'all' : (k as Tab))}>
              <FileIcon f={badge[b]} />
              <div><b>{l}</b><small>{byGroup(g).length} {byGroup(g).length === 1 ? 'file' : 'files'}</small></div>
            </button>
          ))}
        </div>
        {share.options.length ? <div className="mob-share"><ShareSelect id="mfiles-share-to" {...share} /></div> : null}
        {up.uploads.length ? <div className="mup"><UploadList uploads={up.uploads} onRemove={up.remove} /></div> : null}
        <div className="sect">{tab === 'all' ? 'Recent' : TABS.find(([k]) => k === tab)?.[1]}{tab !== 'all' ? <button type="button" className="link-btn" onClick={() => setTab('all')}>See all</button> : null}</div>
        <div className="flist">
          {shown.map((f) => (
            <div className="frow" key={f.id}>
              <FileIcon f={f} />
              <button type="button" className="frow-main" onClick={() => setPreview(f)}>
                <b>{f.name}</b>
                <small>{people.find((p) => p.id === f.uploaderId)?.fullName.split(' ')[0] ?? ''} · {sharedIn(f.conversationId)} · {formatBytes(f.size)}</small>
              </button>
              <button type="button" className="icon-btn" onClick={() => void download(f)} aria-label={`Download ${f.name}`}><Icon name="download" /></button>
              {del.can(f) ? <button type="button" className="icon-btn" onClick={() => void del.remove(f)} aria-label={`Delete ${f.name}`}><Icon name="trash" /></button> : null}
            </div>
          ))}
          {files !== null && !shown.length ? <p className="muted pad">No files yet.</p> : null}
        </div>
      </div>
      {preview ? <FilePreview f={preview} onClose={() => setPreview(null)} /> : null}
    </div>
  );
}

