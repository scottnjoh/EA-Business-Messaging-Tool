// Loads a copy made by export-from-supabase.mjs into this (empty) EA Meet database and data
// folder. The database part happens in ONE transaction: either everything is in, or, on any
// problem, nothing is and the database is exactly as before. With `rehearse` it does all the
// work and all the checks, then undoes the database part on purpose.
//
// What moves: accounts (with their scrambled passwords, so everyone keeps their password),
// profiles, workspaces, conversations, messages, reactions, files, calls and notes, meetings,
// update posts and the console's history; shared files and pictures go into the data folder.
// What doesn't: who is signed in (everyone signs in again once) and email links already sent.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { Client, parseUrl } from './pg.mjs';

// In an order that respects what points at what (a message needs its conversation, and so on).
const ORDER = ['profiles', 'workspaces', 'workspace_members', 'conversations', 'conversation_members', 'messages', 'reactions',
  'files', 'calls', 'call_participants', 'call_notes', 'hidden_calls', 'meetings', 'call_ice_servers', 'app_updates', 'releases'];
const SAFE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const ident = (s) => {
  if (!/^[a-z_][a-z0-9_]*$/.test(s)) throw new Error(`Unexpected column name in the copy: ${s}`);
  return `"${s}"`;
};

async function header(file) {
  const rl = readline.createInterface({ input: fs.createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const line of rl) {
    rl.close();
    return line.split(',').map((c) => c.replace(/^"|"$/g, ''));
  }
  throw new Error(`${file} is empty`);
}

export async function importSupabase({ cfg, dir, rehearse = false, log = console.log }) {
  const at = (...p) => path.join(dir, ...p);
  if (!fs.existsSync(at('manifest.json'))) throw new Error(`${dir} is not a finished copy: there is no manifest.json in it. Run export-from-supabase.mjs first.`);
  const manifest = JSON.parse(fs.readFileSync(at('manifest.json'), 'utf8'));
  const report = { rehearsal: rehearse, tables: {}, people: {}, files: {}, pictures: {}, notes: [] };
  const note = (m) => {
    report.notes.push(m);
    log(`  NOTE: ${m}`);
  };

  const c = await new Client({ ...parseUrl(cfg.databaseUrl), name: 'ea-meet-import' }).connect();
  try {
    // ---- Only into a database that is set up and still empty.
    if (!(await c.query(`select to_regclass('app.users') as t`)).rows[0].t) throw new Error('This database is not set up yet. Run "migrate" first.');
    const have = (await c.query('select count(*)::int as n from app.users')).rows[0].n;
    if (have) throw new Error(`This database already has ${have} account(s). The import only fills an empty database, so that nothing is ever overwritten or duplicated.`);

    await c.exec('begin');
    await c.exec(`set local statement_timeout = 0; set constraints all immediate;`);
    // While loading, the "do this when a row is added" rules stay quiet: the copy already
    // holds their results (a profile for each account, #general memberships, counters).
    // The rules that keep rows pointing at real rows stay ON.
    const all = ['app.users', ...ORDER.map((t) => `public.${t}`)];
    for (const t of all) await c.exec(`alter table ${t} disable trigger user`);
    // A new database comes with a starter workspace and #general; the copy brings its own.
    for (const t of [...ORDER].reverse()) await c.exec(`delete from public.${t}`);

    const stage = async (name) => {
      const file = at('db', `${name}.csv`);
      const cols = await header(file);
      await c.exec(`create temp table stage_${name} (${cols.map((x) => `${ident(x)} text`).join(', ')}) on commit drop`);
      const r = await c.copyIn(`copy stage_${name} from stdin (format csv, header)`, fs.createReadStream(file));
      if (manifest.tables[name] !== r.rowCount) throw new Error(`${name}: the copy says ${manifest.tables[name]} rows but its file holds ${r.rowCount}. Make the copy again.`);
      return cols;
    };

    // ---- Accounts
    log(rehearse ? 'Rehearsal: loading the database (it will be undone at the end)' : 'Loading the database:');
    await stage('users');
    const users = await c.query(`
      insert into app.users (id, email, password_hash, password_set, full_name, invited_at, last_sign_in_at, created_at)
      select id::uuid, lower(btrim(email)),
        case when encrypted_password ~ '^\\$2[aby]\\$' then encrypted_password end,
        encrypted_password ~ '^\\$2[aby]\\$' and (coalesce((raw_user_meta_data::jsonb ->> 'password_set')::boolean, false) or invited_at is null),
        nullif(btrim(raw_user_meta_data::jsonb ->> 'full_name'), ''), invited_at::timestamptz, last_sign_in_at::timestamptz,
        coalesce(created_at::timestamptz, now())
      from stage_users`);
    report.tables.users = users.rowCount;
    log(`  accounts: ${users.rowCount}`);

    // ---- Everything else, column by column as the new database defines it.
    const oldPictures = manifest.avatars?.prefix ?? '';
    const newPictures = `${cfg.publicUrl}/api/media/avatars/`;
    for (const t of ORDER) {
      if (manifest.tables[t] === undefined) {
        note(`${t} was not in the old system; it starts empty.`);
        report.tables[t] = 0;
        continue;
      }
      const cols = await stage(t);
      const target = (await c.query(`
        select a.attname as name, format_type(a.atttypid, a.atttypmod) as type, a.attgenerated <> '' as generated
        from pg_attribute a where a.attrelid = $1::regclass and a.attnum > 0 and not a.attisdropped`, [`public.${t}`])).rows;
      const use = target.filter((x) => !x.generated && cols.includes(x.name));
      const dropped = cols.filter((x) => !target.some((y) => y.name === x));
      if (dropped.length) note(`${t}: old column(s) not used any more, left behind: ${dropped.join(', ')}`);
      const value = (x) => {
        const col = `s.${ident(x.name)}`;
        // Filled in after the messages are in (a conversation can pin one of its messages).
        if (t === 'conversations' && x.name === 'pinned_message_id') return 'null';
        // Pictures now live on this server.
        if (oldPictures && ((t === 'profiles' && x.name === 'avatar_url') || (t === 'workspaces' && x.name === 'logo_url'))) {
          return `case when left(${col}, ${oldPictures.length}) = ${lit(oldPictures)} then ${lit(newPictures)} || substr(${col}, ${oldPictures.length + 1}) else ${col} end`;
        }
        // Emails are kept in small letters, the same as on the account.
        if (t === 'profiles' && x.name === 'email') return `lower(btrim(${col}))`;
        return `${col}::${x.type}`;
      };
      const r = await c.query(`insert into public.${t} (${use.map((x) => ident(x.name)).join(', ')}) select ${use.map(value).join(', ')} from stage_${t} s`);
      report.tables[t] = r.rowCount;
      log(`  ${t}: ${r.rowCount}`);
      if (t === 'messages') {
        await c.query(`update public.conversations c set pinned_message_id = s.pinned_message_id::uuid from stage_conversations s where c.id = s.id::uuid and s.pinned_message_id is not null`);
      }
    }

    // ---- Shared files: copy the bytes, then tell the database which ones really arrived.
    const wanted = (await c.query(`select id, storage_key, size::text as size from public.files where status = 'ready' and deleted_at is null`)).rows;
    const arrived = [];
    const missing = [];
    let bytes = 0;
    for (const f of wanted) {
      const parts = f.storage_key.split('/');
      const src = at('files', ...parts);
      if (parts.length !== 2 || !parts.every((p) => SAFE.test(p)) || !fs.existsSync(src) || fs.statSync(src).size !== Number(f.size)) {
        missing.push(f.storage_key);
        continue;
      }
      const dest = path.join(cfg.dataDir, 'files', ...parts);
      if (!fs.existsSync(dest) || fs.statSync(dest).size !== Number(f.size)) {
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.copyFileSync(src, dest);
        fs.chmodSync(dest, 0o640);
      }
      arrived.push(f.id);
      bytes += Number(f.size);
    }
    await c.query(`update public.files set stored_size = size where id = any($1::uuid[])`, [arrived]);
    report.files = { expected: wanted.length, arrived: arrived.length, megabytes: Number((bytes / 1048576).toFixed(1)), missing };
    log(`  shared files: ${arrived.length} of ${wanted.length} (${report.files.megabytes} MB)`);
    if (missing.length) note(`${missing.length} shared file(s) are not in the copy; they will show as unavailable. Listed under "missing" in the report.`);

    // ---- Pictures
    let pictures = 0;
    const copyTree = (from, to) => {
      if (!fs.existsSync(from)) return;
      for (const e of fs.readdirSync(from, { withFileTypes: true })) {
        if (!SAFE.test(e.name)) continue;
        if (e.isDirectory()) copyTree(path.join(from, e.name), path.join(to, e.name));
        else if (e.isFile()) {
          fs.mkdirSync(to, { recursive: true });
          fs.copyFileSync(path.join(from, e.name), path.join(to, e.name));
          pictures++;
        }
      }
    };
    copyTree(at('avatars'), path.join(cfg.dataDir, 'public', 'avatars'));
    const elsewhere = (await c.query(`
      select count(*)::int as n from (select avatar_url as u from public.profiles union all select logo_url from public.workspaces) x
      where u is not null and left(u, ${newPictures.length}) <> ${lit(newPictures)}`)).rows[0].n;
    report.pictures = { copied: pictures, stillElsewhere: elsewhere };
    log(`  pictures: ${pictures}`);
    if (elsewhere) note(`${elsewhere} picture address(es) still point somewhere else (see the copy's manifest); those people can upload a new picture.`);

    // ---- Counters start after the highest number already used.
    const seqs = (await c.query(`
      select s.oid::regclass::text as seq, d.refobjid::regclass::text as tbl, a.attname as col
      from pg_class s join pg_depend d on d.objid = s.oid and d.deptype in ('a', 'i')
      join pg_attribute a on a.attrelid = d.refobjid and a.attnum = d.refobjsubid
      where s.relkind = 'S' and s.relnamespace in ('public'::regnamespace, 'app'::regnamespace)`)).rows;
    for (const s of seqs) await c.query(`select setval($1::regclass, greatest((select coalesce(max(${ident(s.col)}), 0) from ${s.tbl}), 1))`, [s.seq]);

    for (const t of all) await c.exec(`alter table ${t} enable trigger user`);

    // ---- Checks. Any failure undoes everything.
    const one = async (sql) => (await c.query(sql)).rows[0];
    for (const [name, n] of Object.entries(manifest.tables)) {
      if (report.tables[name] !== n) throw new Error(`${name}: ${n} in the copy, ${report.tables[name]} loaded.`);
    }
    const orphans = await one(`select (select count(*) from app.users u where not exists (select 1 from public.profiles p where p.id = u.id))::int as no_profile`);
    if (orphans.no_profile) note(`${orphans.no_profile} account(s) have no profile (they never finished signing up in the old system).`);
    const people = await one(`select count(*)::int as n, count(*) filter (where password_set)::int as with_password,
      count(*) filter (where not password_set and invited_at is not null)::int as invited from app.users`);
    const owner = await one(`select count(*)::int as n from public.profiles where role = 'admin'`);
    report.people = { accounts: people.n, keepTheirPassword: people.with_password, invitedNotFinished: people.invited,
      needForgotPassword: people.n - people.with_password - people.invited, owners: owner.n };
    if (!owner.n) throw new Error('The copy has no owner account (profiles.role = admin). Stopping: nobody could manage EA Meet.');
    if (report.people.needForgotPassword) note(`${report.people.needForgotPassword} person(s) have no usable password and will use "Forgot password" or an emailed sign-in link.`);
    log(`  people: ${people.n} (${people.with_password} keep their password, ${people.invited} invited but not finished)`);

    if (rehearse) {
      await c.exec('rollback');
      log('Rehearsal finished: everything loaded and checked, then the database was put back to empty. Files copied into the data folder stay (the real run reuses them).');
    } else {
      await c.exec('commit');
      log('Done. Everyone signs in again once, with the password they already have.');
    }
    return report;
  } catch (e) {
    await c.exec('rollback').catch(() => {});
    throw new Error(`${e.message}\nNothing was changed in the database.`);
  } finally {
    c.end();
  }
}

/** A text value written into SQL. Only used for addresses from the settings and the copy's manifest. */
function lit(s) {
  return `'${String(s).replaceAll("'", "''")}'`;
}
