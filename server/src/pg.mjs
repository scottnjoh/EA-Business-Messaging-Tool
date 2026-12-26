// A small PostgreSQL client, so the EA Meet server needs nothing installed besides Node.
//
// It speaks the standard PostgreSQL wire protocol (version 3) and does only what the
// server needs: queries with parameters, several statements in one go (for the database
// files), LISTEN/NOTIFY, COPY in and out (for moving data), password sign-in (SCRAM-SHA-256,
// MD5 or plain) and encrypted connections (?sslmode=require or verify-full in the address).
// Values come back as text, except true/false, whole numbers and JSON, which become
// JavaScript values.
import net from 'node:net';
import tls from 'node:tls';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';

const cstr = (s) => Buffer.concat([Buffer.from(String(s), 'utf8'), Buffer.from([0])]);
const int32 = (n) => {
  const b = Buffer.alloc(4);
  b.writeInt32BE(n);
  return b;
};
const int16 = (n) => {
  const b = Buffer.alloc(2);
  b.writeInt16BE(n);
  return b;
};
/** A protocol message: one type byte, the length, then the body. */
const msg = (type, ...parts) => {
  const body = Buffer.concat(parts);
  return Buffer.concat([Buffer.from(type), int32(body.length + 4), body]);
};

export class PgError extends Error {
  constructor(fields) {
    super(fields.M || 'Database error');
    this.name = 'PgError';
    this.code = fields.C || '';
    this.detail = fields.D;
    this.hint = fields.H;
    this.where = fields.W;
  }
}

/** Turns one text value from the database into a JavaScript value, by its type. */
function decode(text, oid) {
  switch (oid) {
    case 16: return text === 't'; // boolean
    case 20: case 21: case 23: case 26: { // whole numbers
      const n = Number(text);
      return Number.isSafeInteger(n) ? n : text;
    }
    case 700: case 701: return Number(text);
    case 114: case 3802: return JSON.parse(text); // json, jsonb
    default: return text;
  }
}

/** A JavaScript value as the text PostgreSQL expects for a parameter. */
export function encode(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string') return v;
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number' || typeof v === 'bigint') return String(v);
  if (v instanceof Date) return v.toISOString();
  if (Buffer.isBuffer(v)) return `\\x${v.toString('hex')}`;
  if (Array.isArray(v)) return arrayLiteral(v);
  return JSON.stringify(v);
}

/** {"a","b"}: a PostgreSQL array of text-like values. */
export function arrayLiteral(list) {
  return `{${list.map((x) => (x === null || x === undefined ? 'NULL' : `"${String(x).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`)).join(',')}}`;
}

/**
 * Reads "postgres://user:password@host:port/database". A host that starts with "/" (written
 * %2F...) is a Unix socket folder, e.g. postgres://ea_meet@%2Fvar%2Frun%2Fpostgresql/ea_meet
 */
export function parseUrl(url) {
  const u = new URL(url);
  const host = decodeURIComponent(u.hostname);
  return {
    host: host || '127.0.0.1',
    port: Number(u.port || 5432),
    user: decodeURIComponent(u.username || 'postgres'),
    password: decodeURIComponent(u.password || ''),
    database: decodeURIComponent(u.pathname.replace(/^\//, '')) || decodeURIComponent(u.username || 'postgres'),
    // ?sslmode=require encrypts the connection; verify-full also checks who is on the other end
    // (against the usual certificate authorities, or the file given as sslrootcert).
    ssl: u.searchParams.get('sslmode') || undefined,
    ca: u.searchParams.get('sslrootcert') || undefined,
  };
}

export class Client extends EventEmitter {
  constructor(opts) {
    super();
    this.opts = opts;
    this.buf = Buffer.alloc(0);
    this.queue = []; // queries waiting for their turn
    this.active = null; // the query being answered
    this.ready = false;
    this.dead = false;
  }

  connect() {
    return new Promise((resolve, reject) => {
      const o = this.opts;
      this.started = { resolve, reject };
      const local = o.host.startsWith('/');
      const raw = local ? net.connect(`${o.host}/.s.PGSQL.${o.port}`) : net.connect(o.port, o.host);
      raw.setNoDelay(true);
      this.sock = raw;
      const wantTls = !local && o.ssl && o.ssl !== 'disable' && o.ssl !== 'allow' && o.ssl !== 'prefer';
      const begin = () => {
        const params = Buffer.concat([
          cstr('user'), cstr(o.user), cstr('database'), cstr(o.database),
          cstr('application_name'), cstr(o.name || 'ea-meet'), cstr('client_encoding'), cstr('UTF8'), Buffer.from([0]),
        ]);
        this.sock.write(Buffer.concat([int32(params.length + 8), int32(196608), params]));
        this.sock.on('data', (d) => {
          this.buf = this.buf.length ? Buffer.concat([this.buf, d]) : d;
          try {
            this.read();
          } catch (e) {
            this.fail(e);
          }
        });
      };
      raw.on('connect', () => {
        if (!wantTls) return begin();
        // Ask for an encrypted connection first; the server answers with one letter.
        raw.write(Buffer.concat([int32(8), int32(80877103)]));
        raw.once('data', (d) => {
          if (d[0] !== 0x53 /* S */) return this.fail(new Error('The database server does not offer an encrypted connection'));
          const verify = o.ssl === 'verify-full' || o.ssl === 'verify-ca';
          let ca;
          try {
            ca = o.ca ? fs.readFileSync(o.ca) : undefined;
          } catch (e) {
            return this.fail(new Error(`Can't read the certificate file ${o.ca}: ${e.message}`));
          }
          const secure = tls.connect({ socket: raw, host: o.host, servername: net.isIP(o.host) ? undefined : o.host, ca, rejectUnauthorized: verify,
            ...(o.ssl === 'verify-ca' ? { checkServerIdentity: () => undefined } : {}) });
          this.sock = secure;
          secure.on('error', (e) => this.fail(e));
          secure.once('secureConnect', begin);
        });
      });
      raw.on('error', (e) => this.fail(e));
      raw.on('close', () => this.fail(new Error('The database connection closed')));
    });
  }

  /** The connection is gone: everything waiting on it fails. */
  fail(err) {
    if (this.dead) return;
    this.dead = true;
    this.ready = false;
    this.sock?.destroy();
    this.started?.reject(err);
    this.started = null;
    const waiting = [this.active, ...this.queue].filter(Boolean);
    this.active = null;
    this.queue = [];
    for (const q of waiting) q.reject(err);
    this.emit('end', err);
  }

  read() {
    while (this.buf.length >= 5) {
      const len = this.buf.readInt32BE(1);
      if (this.buf.length < len + 1) return;
      const type = String.fromCharCode(this.buf[0]);
      const body = this.buf.subarray(5, len + 1);
      this.buf = this.buf.subarray(len + 1);
      this.handle(type, body);
    }
  }

  handle(type, b) {
    const q = this.active;
    switch (type) {
      case 'R': return this.auth(b);
      case 'Z': // ready for the next query
        if (this.started) {
          this.ready = true;
          this.started.resolve(this);
          this.started = null;
        } else if (q) {
          this.active = null;
          if (q.error) q.reject(q.error);
          else q.resolve({ rows: q.rows, rowCount: q.rowCount });
        }
        return this.next();
      case 'E': {
        const err = new PgError(fields(b));
        if (this.started) return this.fail(err);
        if (q) q.error ??= err;
        return undefined;
      }
      case 'T': { // what the columns are
        if (!q) return undefined;
        const n = b.readInt16BE(0);
        let p = 2;
        q.cols = [];
        q.rows = [];
        for (let i = 0; i < n; i++) {
          const end = b.indexOf(0, p);
          const name = b.toString('utf8', p, end);
          q.cols.push({ name, oid: b.readInt32BE(end + 7) });
          p = end + 19;
        }
        return undefined;
      }
      case 'D': { // one row
        if (!q) return undefined;
        const n = b.readInt16BE(0);
        let p = 2;
        const row = {};
        for (let i = 0; i < n; i++) {
          const len = b.readInt32BE(p);
          p += 4;
          const col = q.cols[i];
          if (len < 0) row[col.name] = null;
          else {
            row[col.name] = decode(b.toString('utf8', p, p + len), col.oid);
            p += len;
          }
        }
        q.rows.push(row);
        return undefined;
      }
      case 'C': { // one statement finished, e.g. "UPDATE 3"
        if (!q) return undefined;
        const n = Number(b.toString('utf8', 0, b.length - 1).split(' ').pop());
        q.rowCount = Number.isFinite(n) ? n : 0;
        return undefined;
      }
      case 'H': return undefined; // COPY ... TO STDOUT is starting
      case 'd': // a piece of COPY data
        if (q?.onData) q.onData(Buffer.from(b));
        return undefined;
      case 'G': // COPY ... FROM STDIN: the server is ready for the data
        if (q?.source) void this.feed(q);
        return undefined;
      case 'A': { // NOTIFY
        const end = b.indexOf(0, 4);
        return void this.emit('notification', { channel: b.toString('utf8', 4, end), payload: b.toString('utf8', end + 1, b.length - 1) });
      }
      default: return undefined; // settings, notices and step confirmations need no action
    }
  }

  auth(b) {
    const o = this.opts;
    const code = b.readInt32BE(0);
    if (code === 0) return; // signed in
    if (code === 3) return void this.sock.write(msg('p', cstr(o.password)));
    if (code === 5) {
      const md5 = (x) => crypto.createHash('md5').update(x).digest('hex');
      const inner = md5(o.password + o.user);
      return void this.sock.write(msg('p', cstr(`md5${md5(Buffer.concat([Buffer.from(inner), b.subarray(4, 8)]))}`)));
    }
    if (code === 10) { // SCRAM-SHA-256, step 1
      const nonce = crypto.randomBytes(18).toString('base64');
      this.scram = { nonce, first: `n=,r=${nonce}` };
      const data = Buffer.from(`n,,${this.scram.first}`);
      return void this.sock.write(msg('p', cstr('SCRAM-SHA-256'), int32(data.length), data));
    }
    if (code === 11) { // step 2: prove we know the password without sending it
      const s = this.scram;
      const server = b.toString('utf8', 4);
      const part = Object.fromEntries(server.split(',').map((kv) => [kv[0], kv.slice(2)]));
      if (!part.r?.startsWith(s.nonce)) throw new Error('The database sign-in was tampered with');
      const salted = crypto.pbkdf2Sync(o.password.normalize('NFKC'), Buffer.from(part.s, 'base64'), Number(part.i), 32, 'sha256');
      const hmac = (key, text) => crypto.createHmac('sha256', key).update(text).digest();
      const clientKey = hmac(salted, 'Client Key');
      const withoutProof = `c=biws,r=${part.r}`;
      const authMessage = `${s.first},${server},${withoutProof}`;
      const signature = hmac(crypto.createHash('sha256').update(clientKey).digest(), authMessage);
      const proof = Buffer.from(clientKey.map((x, i) => x ^ signature[i])).toString('base64');
      s.serverSignature = hmac(hmac(salted, 'Server Key'), authMessage).toString('base64');
      return void this.sock.write(msg('p', Buffer.from(`${withoutProof},p=${proof}`)));
    }
    if (code === 12) { // step 3: check it really is our database
      if (!b.toString('utf8', 4).includes(`v=${this.scram.serverSignature}`)) throw new Error('The database could not prove who it is');
      return;
    }
    throw new Error(`The database asked for a sign-in method this server does not support (${code})`);
  }

  next() {
    if (this.active || !this.ready || this.dead) return;
    const q = this.queue.shift();
    if (!q) return;
    this.active = q;
    if (q.params === undefined) { // several statements, no parameters
      this.sock.write(msg('Q', cstr(q.text)));
      return;
    }
    const vals = q.params.map(encode);
    const bind = [cstr(''), cstr(''), int16(0), int16(vals.length)];
    for (const v of vals) {
      if (v === null) bind.push(int32(-1));
      else {
        const bytes = Buffer.from(v, 'utf8');
        bind.push(int32(bytes.length), bytes);
      }
    }
    bind.push(int16(0));
    this.sock.write(Buffer.concat([
      msg('P', cstr(''), cstr(q.text), int16(0)),
      msg('B', ...bind),
      msg('D', Buffer.from('P'), cstr('')),
      msg('E', cstr(''), int32(0)),
      msg('S'),
    ]));
  }

  /** One statement with $1, $2... parameters. */
  query(text, params = []) {
    return this.enqueue({ text, params });
  }

  /** Several statements separated by ";" (no parameters): used to run the database files. */
  exec(text) {
    return this.enqueue({ text, params: undefined });
  }

  /** COPY (...) TO STDOUT: hands each piece of the output to onData. Resolves with the row count. */
  copyOut(text, onData) {
    return this.enqueue({ text, params: undefined, onData });
  }

  /** COPY table FROM STDIN: sends everything `source` yields (Buffers). Resolves with the row count. */
  copyIn(text, source) {
    return this.enqueue({ text, params: undefined, source });
  }

  async feed(q) {
    try {
      for await (const chunk of q.source) {
        if (this.dead || this.active !== q) return; // the server already refused it
        if (!this.sock.write(msg('d', chunk))) await new Promise((r) => this.sock.once('drain', r));
      }
      this.sock.write(msg('c'));
    } catch (e) {
      // Reading the data failed: tell the server to drop what it got so far.
      if (!this.dead) this.sock.write(msg('f', cstr(String(e.message).slice(0, 200))));
      q.error ??= e;
    }
  }

  enqueue(q) {
    return new Promise((resolve, reject) => {
      if (this.dead) return reject(new Error('The database connection is closed'));
      this.queue.push({ ...q, resolve, reject, rows: [], cols: [], rowCount: 0, error: null });
      this.next();
    });
  }

  end() {
    if (this.dead) return;
    try {
      this.sock.write(msg('X'));
    } catch { /* already gone */ }
    this.dead = true;
    this.sock.destroy();
  }
}

/** The fields of an error message from the database (M = message, C = code, ...). */
function fields(b) {
  const out = {};
  let p = 0;
  while (p < b.length && b[p] !== 0) {
    const end = b.indexOf(0, p + 1);
    out[String.fromCharCode(b[p])] = b.toString('utf8', p + 1, end);
    p = end + 1;
  }
  return out;
}

/** A few connections shared by all requests. */
export class Pool {
  constructor(opts, size = 5) {
    this.opts = opts;
    this.size = size;
    this.idle = [];
    this.count = 0;
    this.waiting = [];
    this.closed = false;
  }

  async acquire() {
    if (this.closed) throw new Error('The database pool is closed');
    for (;;) {
      const c = this.idle.pop();
      if (!c) break;
      if (!c.dead) return c;
      this.count--;
    }
    if (this.count < this.size) {
      this.count++;
      try {
        return await new Client(this.opts).connect();
      } catch (e) {
        this.count--;
        throw e;
      }
    }
    return new Promise((resolve, reject) => this.waiting.push({ resolve, reject }));
  }

  release(c) {
    if (c.dead || this.closed) {
      if (!c.dead) c.end();
      this.count--;
      const w = this.waiting.shift();
      if (w) this.acquire().then(w.resolve, w.reject);
      return;
    }
    const w = this.waiting.shift();
    if (w) w.resolve(c);
    else this.idle.push(c);
  }

  async query(text, params = []) {
    const c = await this.acquire();
    try {
      return await c.query(text, params);
    } finally {
      this.release(c);
    }
  }

  /** Runs fn inside one transaction; anything it throws undoes the lot. */
  async tx(fn) {
    const c = await this.acquire();
    try {
      await c.query('begin');
      const out = await fn(c);
      await c.query('commit');
      return out;
    } catch (e) {
      if (!c.dead) await c.query('rollback').catch(() => {});
      throw e;
    } finally {
      this.release(c);
    }
  }

  async end() {
    this.closed = true;
    for (const c of this.idle) c.end();
    this.idle = [];
    for (const w of this.waiting) w.reject(new Error('The database pool is closed'));
    this.waiting = [];
  }
}

/**
 * Keeps one connection listening on a NOTIFY channel, and reconnects by itself.
 * onReconnect is called after a gap, because changes made meanwhile were not heard.
 */
export function listen(opts, channel, onMessage, onReconnect = () => {}) {
  let client = null;
  let stopped = false;
  let delay = 500;
  let first = true;
  const start = async () => {
    if (stopped) return;
    try {
      client = await new Client({ ...opts, name: 'ea-meet-listen' }).connect();
      client.on('notification', (n) => {
        if (n.channel === channel) onMessage(n.payload);
      });
      client.on('end', () => {
        if (!stopped) setTimeout(start, delay);
      });
      await client.query(`listen ${channel}`);
      delay = 500;
      if (!first) onReconnect();
      first = false;
    } catch {
      delay = Math.min(delay * 2, 15_000);
      if (!stopped && (!client || client.dead)) setTimeout(start, delay);
    }
  };
  const ready = start();
  return {
    ready,
    stop() {
      stopped = true;
      client?.end();
    },
  };
}
