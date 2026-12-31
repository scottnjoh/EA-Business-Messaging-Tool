#!/usr/bin/env node
// EA Meet server tools. Run on the server, with the same settings as the server itself:
//
//   node --env-file=/etc/ea-meet/env cli.mjs <command>
//
//   check                          are the settings, database, data folder and email all right?
//   test-mail <email>              send a test email with the current email settings
//   test-storage                   make the bucket for backups at Wasabi if needed, and try it
//   storage-sync                   copy every shared file that isn't at Wasabi yet, now
//   storage-backup <name>          store what comes in (< file) as backups/<name>, and remove backups older than 14 days
//   storage-list                   the backups in the bucket
//   storage-get <name>             write backups/<name> out (> file)
//   test-relay                     ask your own call relay for a connection
//   migrate                        bring the database up to date
//   create-owner <email> [name]    make the first account (the owner) and print its set-password link
//   password-link <email>          print a one-time link to choose a new password (if email is down)
//   two-step-off <email>           turn two-step sign-in off for someone who lost their phone and recovery codes
//   announce --from <sha> --to <sha> | --message "text"
//                                  post "what's new" in #ea-meet-updates
//   import-supabase <folder> [--rehearse]
//                                  load a copy made by export-from-supabase.mjs into this empty database
//                                  (docs/MOVING-FROM-SUPABASE.md). --rehearse does everything, checks it, then undoes it.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { createStorage, tryBucket } from './src/bucket.mjs';
import { loadConfig } from './src/config.mjs';
import { createFiles } from './src/files.mjs';
import { createDb, migrate } from './src/db.mjs';
import { createAuth, cleanEmail, validEmail } from './src/auth.mjs';
import { createMailer } from './src/mail.mjs';
import { importSupabase } from './src/import.mjs';
import { relayLogin } from './src/calls.mjs';
import { checkTurn } from './src/turncheck.mjs';

const [cmd, ...args] = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const fail = (m) => {
  console.error(m);
  process.exit(1);
};

let cfg;
try {
  cfg = loadConfig();
} catch (e) {
  fail(e.message);
}
const db = createDb(cfg.databaseUrl, 2);
const auth = createAuth(db);

async function userByEmail(email) {
  return db.one('select id, email from app.users where email = $1', [cleanEmail(email)]);
}

function testRelay() {
  const m = /^turn:([^:?]+)(?::(\d+))?/.exec(cfg.turn.urls.find((u) => u.startsWith('turn:')) ?? '');
  if (!m) throw new Error('TURN_URLS has no address that starts with "turn:".');
  return checkTurn({ host: m[1], port: Number(m[2] || 3478), ...relayLogin(cfg.turn.secret, 'check') });
}

const BACKUP_NAME = /^[a-z]+-[A-Za-z0-9._-]{1,80}$/;
function needStorage() {
  if (!cfg.bucket) fail('Wasabi is not set up. Set it up with deploy/setup-storage.sh');
  return createStorage(cfg.bucket);
}

const commands = {
  async 'test-mail'() {
    const to = cleanEmail(args[0]);
    if (!validEmail(to)) fail('Give an email address, for example: cli.mjs test-mail you@example.com');
    try {
      await createMailer(cfg.mail, cfg.dataDir).send({
        to, subject: 'EA Meet can send email', text: 'This is a test from your EA Meet server. Email is working.', html: '<p>This is a test from your EA Meet server. Email is working.</p>',
      });
    } catch (e) {
      fail(`The test email was not sent. ${e.message}`);
    }
    console.log(`Accepted for ${to}, sent from ${cfg.mail.from}.`);
  },

  async 'test-relay'() {
    if (!cfg.turn.urls.length || !cfg.turn.secret) fail('Your own call relay is not set up (docs/CALLS.md).');
    try {
      console.log(`The relay works. It gave out ${await testRelay()}.`);
    } catch (e) {
      fail(`The relay does not work yet. ${e.message}`);
    }
  },

  async check() {
    const ok = (label, detail = '') => console.log(`  ok   ${label}${detail ? `: ${detail}` : ''}`);
    const bad = (label, detail) => {
      console.log(`  FAIL ${label}: ${detail}`);
      process.exitCode = 1;
    };
    console.log('EA Meet server check');
    ok('settings', `${cfg.publicUrl} (app at ${cfg.appUrl})`);
    try {
      const v = await db.one('select version() as v, current_user as u, current_database() as d');
      ok('database', `${v.v.split(' ').slice(0, 2).join(' ')}, signed in as ${v.u} to ${v.d}`);
      const m = await db.one("select to_regclass('app.migrations') as t");
      if (!m.t) bad('database files', 'not run yet: run "migrate"');
      else {
        const n = await db.one('select count(*)::int as n from app.migrations');
        const have = fs.readdirSync(new URL('./db/migrations', import.meta.url)).filter((f) => f.endsWith('.sql')).length;
        if (n.n < have) bad('database files', `${have - n.n} not run yet: run "migrate"`);
        else ok('database files', `${n.n} applied`);
        const u = await db.one('select count(*)::int as n from app.users');
        ok('accounts', String(u.n) + (u.n ? '' : ' (make the first one with "create-owner")'));
      }
    } catch (e) {
      bad('database', e.message);
    }
    try {
      fs.mkdirSync(cfg.dataDir, { recursive: true });
      const probe = `${cfg.dataDir}/.write-test`;
      fs.writeFileSync(probe, 'x');
      fs.rmSync(probe);
      const s = fs.statfsSync(cfg.dataDir);
      ok('data folder', `${cfg.dataDir}, ${(Number(s.bavail) * Number(s.bsize) / 1024 ** 3).toFixed(1)} GB free`);
    } catch (e) {
      bad('data folder', e.message);
    }
    if (cfg.bucket) {
      try {
        await tryBucket(await createStorage(cfg.bucket).readyForBackups());
        ok('file storage', `Wasabi, buckets "${cfg.bucket.name}-…" in ${cfg.bucket.region}, and it works`);
      } catch (e) {
        bad('file storage', `Wasabi, buckets "${cfg.bucket.name}-…": ${e.message}`);
      }
    } else console.log('  note file storage: only this server’s disk. Clients have a storage limit, and there is no backup elsewhere (docs/FILES.md).');
    if (cfg.mail.mode === 'none') bad('email', 'not set up: set MAILERSEND_API_TOKEN, or SMTP_HOST, SMTP_USER and SMTP_PASS');
    else ok('email', `${cfg.mail.mode}, from ${cfg.mail.from || '(file only)'}`);
    if (cfg.turn.urls.length && cfg.turn.secret) {
      try {
        await testRelay();
        ok('call relay', 'your own relay, and it answers');
      } catch (e) {
        bad('call relay', e.message);
      }
    } else if (cfg.turn.turnixToken) ok('call relay', 'Turnix');
    else console.log('  note call relay: none set. Calls between different networks may not connect (docs/CALLS.md).');
  },

  async 'test-storage'() {
    const bucket = await needStorage().readyForBackups();
    await tryBucket(bucket);
    console.log(`The bucket "${bucket.name}" works and is private: something was stored, read back and removed.`);
  },

  async 'storage-sync'() {
    const done = await createFiles(db, cfg, { storage: needStorage(), log: console.log }).toBucket();
    console.log(`${done.copied} file(s) copied to Wasabi, each to its own company’s bucket.`);
    if (done.failed) fail(`${done.failed} file(s) could not be copied.`);
  },

  async 'storage-backup'() {
    if (!BACKUP_NAME.test(args[0] ?? '')) fail('Usage: storage-backup <name> < file');
    const bucket = await needStorage().readyForBackups();
    if (!fs.fstatSync(0).isFile()) fail('Give it a file:  storage-backup <name> < file');
    const size = await bucket.put(`backups/${args[0]}`, () => fs.createReadStream('', { fd: 0, start: 0, autoClose: false }));
    if ((await bucket.size(`backups/${args[0]}`)) !== size) fail('The copy in the bucket is not complete.');
    // The date is in the name, so what is old doesn't depend on this server's or the bucket's clock settings.
    const oldest = new Date(Date.now() - 14 * 86_400_000).toISOString().slice(0, 10);
    const kind = args[0].split('-')[0];
    for (const f of await bucket.list(`backups/${kind}-`)) {
      const day = /-(\d{4}-\d\d-\d\d)_/.exec(f.key)?.[1];
      if (day && day < oldest) await bucket.remove(f.key);
    }
    console.log(`Stored in the bucket: backups/${args[0]} (${(size / 1024 ** 2).toFixed(1)} MB)`);
  },

  async 'storage-list'() {
    const all = await needStorage().backups.list('backups/');
    for (const f of all) console.log(`${f.key.slice(8)}  ${(f.size / 1024 ** 2).toFixed(1)} MB`);
    if (!all.length) console.log('No backups in the bucket yet.');
  },

  async 'storage-get'() {
    if (!BACKUP_NAME.test(args[0] ?? '')) fail('Usage: storage-get <name> > file     (names: storage-list)');
    await pipeline(await needStorage().backups.get(`backups/${args[0]}`), process.stdout);
  },

  async migrate() {
    const ran = await migrate(db, undefined, (m) => console.log(m));
    console.log(ran.length ? `Done: ${ran.length} database file(s) applied.` : 'The database is already up to date.');
  },

  async 'create-owner'() {
    const email = cleanEmail(args[0]);
    if (!validEmail(email)) fail('Usage: create-owner <email> [full name]');
    const n = await db.one('select count(*)::int as n from app.users');
    if (n.n > 0 && !(await userByEmail(email))) fail('There are accounts already. Sign in as an admin and invite people from the app instead.');
    const u = (await userByEmail(email))
      ?? (await db.one('insert into app.users (email, full_name, invited_at) values ($1, $2, now()) returning id, email', [email, args.slice(1).join(' ') || null]));
    const { token } = await auth.emailToken(u.id, 'invite');
    const prof = await db.one('select role from public.profiles where id = $1', [u.id]);
    console.log(`Account ${u.email} is ready${prof?.role === 'admin' ? ' (owner)' : ''}. Open this link once, within 7 days, to choose the password:\n`);
    console.log(`  ${cfg.appUrl}/#/accept-invite?token_hash=${encodeURIComponent(token)}\n`);
  },

  async 'password-link'() {
    const u = await userByEmail(args[0] ?? '');
    if (!u) fail('No account has that email.');
    const { token } = await auth.emailToken(u.id, 'recovery');
    console.log(`Open this link once, within 1 hour, to choose a new password for ${u.email}:\n`);
    console.log(`  ${cfg.appUrl}/#/reset-password?token_hash=${encodeURIComponent(token)}\n`);
  },

  async 'two-step-off'() {
    const u = await userByEmail(args[0] ?? '');
    if (!u) fail('No account has that email.');
    console.log(await auth.twoStepOff(u.id, null, true) ? `Two-step sign-in is off for ${u.email}. They sign in with their password again.` : `Two-step sign-in was not on for ${u.email}.`);
  },
  async announce() {
    let lines;
    let ref;
    const manual = flag('message');
    if (manual?.trim()) {
      lines = [manual.trim()];
      ref = `manual-${Date.now()}`;
    } else {
      const from = flag('from');
      const to = flag('to');
      if (!/^[0-9a-f]{7,40}$/.test(from ?? '') || !/^[0-9a-f]{7,40}$/.test(to ?? '')) fail('Usage: announce --from <sha> --to <sha>   or   announce --message "text"');
      const out = execFileSync('git', ['log', '--no-merges', '--reverse', '--format=%s%x00%b%x01', `${from}..${to}`], { encoding: 'utf8', cwd: new URL('..', import.meta.url) });
      lines = out.split('\x01').map((c) => c.trim()).filter(Boolean)
        .filter((c) => !/\[no announce\]/i.test(c))
        .map((c) => `• ${c.split('\0')[0].trim()}`);
      ref = to;
    }
    if (!lines.length) return console.log('Nothing to announce.');
    const day = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Douala' });
    const body = `🚀 EA Meet update · ${day}\n\n${lines.join('\n')}\n\nReload the app (or reopen it) to get the latest version.`;
    const r = await db.one('select public.post_app_update($1, $2) as n', [body, ref]);
    console.log(r.n ? `Posted to ${r.n} workspace(s):\n${body}` : 'Already announced.');
  },

  async 'import-supabase'() {
    if (!args[0] || args[0].startsWith('--')) fail('Usage: import-supabase <folder made by export-from-supabase.mjs> [--rehearse]');
    const report = await importSupabase({ cfg, dir: args[0], rehearse: args.includes('--rehearse'), log: console.log });
    const file = `${args[0].replace(/\/+$/, '')}/import-report${args.includes('--rehearse') ? '-rehearsal' : ''}.json`;
    fs.writeFileSync(file, JSON.stringify(report, null, 2));
    console.log(`Report saved: ${file}`);
  },

  async 'test-email'() {
    if (!validEmail(cleanEmail(args[0]))) fail('Usage: test-email <address>');
    await createMailer(cfg.mail, cfg.dataDir).send({ to: cleanEmail(args[0]), subject: 'EA Meet email test', text: 'Email from your EA Meet server works.', html: '<p>Email from your EA Meet server works.</p>' });
    console.log('Sent. Check that inbox (and its spam folder).');
  },
};

if (!commands[cmd]) {
  fail(`Commands: ${Object.keys(commands).join(', ')}\nSee the top of server/cli.mjs for what each one does.`);
}
try {
  await commands[cmd]();
} catch (e) {
  console.error(`Failed: ${e.message}`);
  process.exitCode = 1;
} finally {
  await db.end();
}
