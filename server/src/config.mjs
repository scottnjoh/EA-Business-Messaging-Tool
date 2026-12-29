// The server's settings, all read from environment variables (see deploy/env.example).
import path from 'node:path';

const list = (s) => String(s ?? '').split(',').map((x) => x.trim()).filter(Boolean);
const trimUrl = (s) => String(s ?? '').trim().replace(/\/+$/, '');

export function loadConfig(env = process.env) {
  const problems = [];
  const need = (name) => {
    const v = String(env[name] ?? '').trim();
    if (!v) problems.push(`${name} is not set`);
    return v;
  };
  const publicUrl = trimUrl(need('PUBLIC_URL'));
  const appUrl = trimUrl(env.APP_URL) || publicUrl;
  const consoleUrl = trimUrl(env.CONSOLE_URL);
  const fileSecret = need('FILE_SECRET');
  if (fileSecret && fileSecret.length < 32) problems.push('FILE_SECRET must be at least 32 characters (make one with: openssl rand -hex 32)');
  const origin = (u) => {
    try {
      return new URL(u).origin;
    } catch {
      return '';
    }
  };
  const cfg = {
    databaseUrl: need('DATABASE_URL'),
    host: env.HOST || '127.0.0.1',
    port: Number(env.PORT || 8787),
    /** Where the server is reached from outside, without "/api", e.g. https://meet.example.com */
    publicUrl,
    /** Where the web app is opened; email links point here. */
    appUrl,
    consoleUrl,
    /** Web addresses allowed to call the server from a browser. The desktop app is always allowed. */
    allowedOrigins: [...new Set([origin(appUrl), origin(publicUrl), origin(consoleUrl), 'http://tauri.localhost', 'tauri://localhost', ...list(env.ALLOWED_ORIGINS)].filter(Boolean))],
    dataDir: path.resolve(need('DATA_DIR') || './data'),
    fileSecret,
    /** Behind Caddy on the same machine, the visitor's address is in X-Forwarded-For. */
    trustProxy: env.TRUST_PROXY !== '0',
    poolSize: Number(env.DB_POOL || 5),
    mail: {
      // The logo in emails: only from an address that mail programs can reach.
      logo: appUrl.startsWith('https://') ? `${appUrl}/icons/email-logo.png` : '',
      mode: env.MAIL_MODE || (env.MAILERSEND_API_TOKEN ? 'mailersend' : env.SMTP_HOST ? 'smtp' : 'none'),
      from: env.MAIL_FROM || '',
      fromName: env.MAIL_FROM_NAME || 'EA Meet',
      apiToken: env.MAILERSEND_API_TOKEN || '',
      smtp: { host: env.SMTP_HOST || '', port: Number(env.SMTP_PORT || 587), user: env.SMTP_USER || '', pass: env.SMTP_PASS || '' },
    },
    turn: {
      /** Your own relay (coturn): its addresses and the shared secret from its config. */
      urls: list(env.TURN_URLS),
      secret: env.TURN_SECRET || '',
      /** Or a hosted relay from Turnix. */
      turnixToken: env.TURNIX_API_TOKEN || '',
      stun: list(env.STUN_URLS),
    },
    console: {
      githubToken: env.GITHUB_TOKEN || '',
      repo: env.GITHUB_REPO || 'scottnjoh/EA-Business-Messaging-Tool',
      developmentUrl: trimUrl(env.DEVELOPMENT_URL),
      stagingUrl: trimUrl(env.STAGING_URL),
      productionUrl: trimUrl(env.PRODUCTION_URL) || appUrl,
    },
    /** Buckets at Wasabi for shared files and backups (docs/FILES.md); their names all start with `name`. Null = files stay on this server. */
    bucket: env.WASABI_NAME ? {
      name: String(env.WASABI_NAME).trim(), region: env.WASABI_REGION || '',
      endpoint: trimUrl(env.WASABI_ENDPOINT) || `https://s3.${env.WASABI_REGION}.wasabisys.com`,
      keyId: env.WASABI_KEY_ID || '', secret: env.WASABI_SECRET || '',
      /** Files that are in the bucket also stay here, so that they open at once, up to this many bytes. */
      keepHere: Number(env.FILES_HERE_GB || 10) * 1024 ** 3,
    } : null,
    /** Written by deploy/backup.sh after each backup, so the console can show when the last one was. */
    backupStamp: env.BACKUP_STAMP || '/etc/ea-meet/last-backup',
    /** Written by deploy/auto-update.sh: one line about the last automatic update. */
    updateNote: env.UPDATE_NOTE || path.join(path.dirname(env.BACKUP_STAMP || '/etc/ea-meet/last-backup'), 'auto-update-last'),
    livekit: { url: env.LIVEKIT_URL || '', key: env.LIVEKIT_API_KEY || '', secret: env.LIVEKIT_API_SECRET || '' },
  };
  if (cfg.mail.mode !== 'none' && cfg.mail.mode !== 'file' && !cfg.mail.from) problems.push('MAIL_FROM is not set (the address emails are sent from)');
  if (cfg.bucket && !(cfg.bucket.region && cfg.bucket.keyId && cfg.bucket.secret)) problems.push('WASABI_NAME is set, but not all of WASABI_REGION, WASABI_KEY_ID and WASABI_SECRET');
  if (cfg.bucket && !/^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$/.test(cfg.bucket.name)) problems.push('WASABI_NAME must be 3 to 30 small letters, digits and hyphens');
  if (problems.length) {
    const e = new Error(`The server's settings are incomplete:\n  - ${problems.join('\n  - ')}`);
    e.problems = problems;
    throw e;
  }
  return cfg;
}
