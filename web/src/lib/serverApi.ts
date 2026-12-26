import { lang, said } from './i18n';
/**
 * How the app talks to the EA Meet server: ordinary web requests for everything it reads
 * and changes, and one long-lived connection for live updates (new messages, who is
 * typing or online, call signalling).
 *
 * The sign-in is a token the server handed out. With "Keep me signed in" it is kept in
 * this browser until you sign out; without, only until the tab closes.
 */

export interface ServerUser {
  id: string;
  email: string;
  needsPassword: boolean;
}
export interface ServerSession {
  token: string;
  user: ServerUser;
}

/** What arrives on the live connection. */
export type LiveEvent =
  | { k: 'hello'; cid: string; presence: Record<string, 'online' | 'away'>; again: boolean }
  | { k: 'down' }
  | { k: 'resync' }
  | { k: 'signed-out' }
  | { k: 'db'; t: string; op: 'INSERT' | 'UPDATE' | 'DELETE'; new: Record<string, unknown>; old: Record<string, unknown> }
  | { k: 'typing'; conversationId: string; userId: string }
  | { k: 'presence'; userId: string; status: 'online' | 'away' | 'offline' }
  | { k: 'peers'; call: string; ids: string[]; gone?: string[] }
  | { k: 'signal'; call: string; m: unknown };

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(said(message)); // the server writes English
    this.status = status;
  }
}

const SESSION_KEY = 'eameet.session';
/** '0' when "Keep me signed in" was left off. */
const REMEMBER_KEY = 'parley.remember';
const OFFLINE = 'Can’t reach EA Meet. Check your internet connection and try again.';

export type ServerApi = ReturnType<typeof createServerApi>;

/** With `guest`, talks as a guest in one call: nothing is kept in this browser, and only /api/guest is used. */
export function createServerApi(baseUrl: string, guest?: ServerSession) {
  const base = `${baseUrl.replace(/\/+$/, '')}/api${guest ? '/guest' : ''}`;
  const authListeners = new Set<(s: ServerSession | null) => void>();

  // ---------------------------------------------------------------- The saved sign-in

  const read = (): ServerSession | null => {
    for (const store of [localStorage, sessionStorage]) {
      try {
        const s = JSON.parse(store.getItem(SESSION_KEY) ?? 'null') as ServerSession | null;
        if (s?.token && s.user?.id) return s;
      } catch {
        /* unreadable: treat as signed out */
      }
    }
    return null;
  };
  let session = guest ?? read();
  const save = (s: ServerSession | null, tell = true) => {
    const changed = s?.token !== session?.token || s?.user.needsPassword !== session?.user.needsPassword;
    session = s;
    if (!guest) {
      localStorage.removeItem(SESSION_KEY);
      sessionStorage.removeItem(SESSION_KEY);
    }
    if (s && !guest) (localStorage.getItem(REMEMBER_KEY) === '0' ? sessionStorage : localStorage).setItem(SESSION_KEY, JSON.stringify(s));
    if (!s) stopLive();
    if (tell && changed) authListeners.forEach((l) => l(s));
  };
  // Signing in or out in another tab of this browser is followed here too.
  window.addEventListener('storage', (e) => {
    if (guest || e.key !== SESSION_KEY) return;
    const next = read();
    if (next?.token === session?.token) return;
    session = next;
    if (!next) stopLive();
    authListeners.forEach((l) => l(next));
  });

  // ---------------------------------------------------------------- Requests

  async function request<T>(method: string, path: string, body?: unknown, o: { anonymous?: boolean; keepalive?: boolean } = {}): Promise<T> {
    const token = o.anonymous ? null : session?.token;
    let res: Response;
    try {
      res = await fetch(base + path, {
        method,
        headers: { 'Accept-Language': lang, ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        ...(o.keepalive ? { keepalive: true } : {}),
      });
    } catch {
      throw new ApiError(0, OFFLINE);
    }
    let data: unknown = null;
    try {
      data = await res.json();
    } catch {
      /* no body */
    }
    if (!res.ok) {
      // The sign-in is no longer valid (signed out everywhere, or expired): back to the sign-in screen.
      if (res.status === 401 && token && token === session?.token) save(null);
      throw new ApiError(res.status, (data as { error?: string } | null)?.error ?? 'Something went wrong. Try again.');
    }
    return data as T;
  }

  /** Sends a file's bytes, reporting progress (0 to 1). */
  function upload<T>(method: 'PUT' | 'POST', path: string, body: Blob, onProgress?: (fraction: number) => void): Promise<T> {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open(method, base + path);
      if (session) xhr.setRequestHeader('Authorization', `Bearer ${session.token}`);
      xhr.setRequestHeader('Content-Type', 'application/octet-stream');
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) onProgress?.(e.loaded / e.total);
      };
      xhr.onerror = () => reject(new ApiError(0, OFFLINE));
      xhr.onload = () => {
        let data: unknown = null;
        try {
          data = JSON.parse(xhr.responseText);
        } catch {
          /* no body */
        }
        if (xhr.status >= 200 && xhr.status < 300) resolve(data as T);
        else reject(new ApiError(xhr.status, (data as { error?: string } | null)?.error ?? 'Upload failed. Please try again.'));
      };
      xhr.send(body);
    });
  }

  // ---------------------------------------------------------------- The live connection

  const liveListeners = new Set<(e: LiveEvent) => void>();
  let liveCtl: AbortController | null = null;
  let cid: string | null = null;
  let cidWaiters: ((cid: string) => void)[] = [];
  const emit = (e: LiveEvent) => liveListeners.forEach((l) => l(e));

  function stopLive() {
    liveCtl?.abort();
    liveCtl = null;
    cid = null;
  }

  async function runLive(ctl: AbortController) {
    let delay = 1000;
    let connectedBefore = false;
    while (!ctl.signal.aborted && session) {
      // The server sends something at least every 20 seconds; long silence means the line is dead.
      let lastHeard = Date.now();
      const attempt = new AbortController();
      const stop = () => attempt.abort();
      ctl.signal.addEventListener('abort', stop);
      const watchdog = window.setInterval(() => {
        if (Date.now() - lastHeard > 45_000) attempt.abort();
      }, 5_000);
      // A phone that changes network: the old line is dead, whatever it still says.
      window.addEventListener('online', stop);
      try {
        const res = await fetch(`${base}/events`, { headers: { 'Accept-Language': lang, Authorization: `Bearer ${session.token}` }, signal: attempt.signal, cache: 'no-store' });
        if (res.status === 401) {
          save(null);
          return;
        }
        if (!res.ok || !res.body) throw new Error('not connected');
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = '';
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          lastHeard = Date.now();
          buf += dec.decode(value, { stream: true });
          let i: number;
          while ((i = buf.indexOf('\n\n')) >= 0) {
            const block = buf.slice(0, i);
            buf = buf.slice(i + 2);
            if (!block.startsWith('data: ')) continue; // keep-alive
            const e = JSON.parse(block.slice(6)) as LiveEvent;
            if (e.k === 'hello') {
              cid = e.cid;
              delay = 1000;
              cidWaiters.forEach((w) => w(e.cid));
              cidWaiters = [];
              emit({ ...e, again: connectedBefore });
              connectedBefore = true;
            } else if (e.k === 'signed-out') {
              save(null);
              return;
            } else emit(e);
          }
        }
      } catch {
        /* dropped: try again below */
      } finally {
        window.clearInterval(watchdog);
        window.removeEventListener('online', stop);
        ctl.signal.removeEventListener('abort', stop);
      }
      if (ctl.signal.aborted) return;
      if (cid) {
        cid = null;
        emit({ k: 'down' });
      }
      await new Promise((r) => window.setTimeout(r, delay));
      delay = Math.min(delay * 2, 15_000);
    }
  }

  /** Listens to live events. The connection opens with the first listener and closes with the last. */
  function live(listener: (e: LiveEvent) => void): () => void {
    liveListeners.add(listener);
    if (!liveCtl && session) {
      liveCtl = new AbortController();
      void runLive(liveCtl);
    }
    return () => {
      liveListeners.delete(listener);
      if (!liveListeners.size) stopLive();
    };
  }

  /** The id of this app's live connection, once it is up (needed for typing, status and calls). */
  const connectionId = (): Promise<string> => (cid ? Promise.resolve(cid) : new Promise((resolve) => cidWaiters.push(resolve)));

  return {
    base,
    session: () => session,
    setSession: save,
    onAuthChange(cb: (s: ServerSession | null) => void) {
      authListeners.add(cb);
      return () => void authListeners.delete(cb);
    },
    request,
    get: <T>(path: string) => request<T>('GET', path),
    post: <T>(path: string, body: unknown = {}, o?: { anonymous?: boolean; keepalive?: boolean }) => request<T>('POST', path, body, o),
    /** Runs one of the database's functions as you (server/db/migrations). */
    rpc: <T>(fn: string, args: Record<string, unknown> = {}) => request<T>('POST', `/rpc/${fn}`, args),
    upload,
    live,
    connectionId,
    currentConnectionId: () => cid,
    setRemember(remember: boolean) {
      localStorage.setItem(REMEMBER_KEY, remember ? '1' : '0');
    },
  };
}
