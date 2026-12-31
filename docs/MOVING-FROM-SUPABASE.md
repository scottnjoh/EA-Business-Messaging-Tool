# Moving EA Meet's data from Supabase to your own server

This is done once. It copies everything from the old hosted system to your server:
accounts (people keep their passwords), workspaces, channels, groups, messages, reactions,
shared files, profile pictures, call history, notes, meetings and the update posts.

The move is built so that a mistake cannot lose data:

- **The old system is only read.** The export opens the old database read-only and only
  downloads files. Nothing there is changed or deleted, so until you close it yourself,
  it stays a complete, working fallback.
- **The import is all or nothing.** It loads everything in one step. If anything is
  wrong (a row missing, a file count that doesn't match) it stops and the new database is
  left exactly as it was.
- **You can rehearse.** A rehearsal does the whole import, checks it, and undoes it.

When the move is finished and checked, this guide and the move tools
(`server/export-from-supabase.mjs`, `server/src/import.mjs`, `server/test/fixtures/old-system/`)
can be deleted. Nothing else in EA Meet mentions the old system.

## What does not move

| | What happens |
|---|---|
| Being signed in | Everyone signs in again once, with the same email and password |
| Invites that were sent but never used | The person is listed in the report; invite them again from the app |
| Sign-in and reset emails already sent | Those links stop working; ask for a new one |
| The call relay token | It was stored encrypted in the old system and can't be read out. Copy it from your Turnix account into `TURNIX_API_TOKEN` (or create a new token there) |
| Email settings | Already set on the new server (`MAILERSEND_API_TOKEN`) |

## Before you start

1. The new server is set up and its check passes: [SERVER-SETUP.md](SERVER-SETUP.md),
   steps 1 to 9. **Do not create an owner account** (step 10): the import needs an empty
   server, and your account comes over with the data.
2. From the Supabase dashboard, have these three things ready:
   - **Database address:** *Connect* (top of the project) → *Session pooler* → copy the
     connection string and put your database password in place of `[YOUR-PASSWORD]`.
   - **Project address:** like `https://abcdefgh.supabase.co`.
   - **Secret key:** *Project Settings → API Keys* → the **secret** key (or the legacy
     `service_role` key). It is needed to download the shared files.
3. On the new server, put them in a file only the server can read, and make the folder
   the copy goes into:

```bash
nano /etc/ea-meet/old-system.env
```

```
SUPABASE_DB_URL=postgresql://postgres.abcdefgh:YOUR-DATABASE-PASSWORD@aws-0-xx-xxxx-1.pooler.supabase.com:5432/postgres
SUPABASE_URL=https://abcdefgh.supabase.co
SUPABASE_SERVICE_ROLE_KEY=the-secret-key
```

```bash
chown root:eameet /etc/ea-meet/old-system.env && chmod 640 /etc/ea-meet/old-system.env
mkdir -p /var/lib/ea-meet-move && chown eameet:eameet /var/lib/ea-meet-move && chmod 700 /var/lib/ea-meet-move
```

These are the keys to all of EA Meet's data. Type them only into that file: never into
chat, email or the repository.

## Step 1: Rehearse (any day; people keep working as usual)

```bash
cd /opt/ea-meet/server
runuser -u eameet -- node --env-file=/etc/ea-meet/old-system.env export-from-supabase.mjs --out /var/lib/ea-meet-move
systemctl stop ea-meet
runuser -u eameet -- node --env-file=/etc/ea-meet/env cli.mjs import-supabase /var/lib/ea-meet-move --rehearse
systemctl start ea-meet
```

The first command makes the copy and lists what it took. The rehearsal prints a report:

- **Each table with its number of rows.** They must match the export's list.
- **People:** how many keep their password, how many were invited but never finished,
  and how many (normally none) will need *Forgot password*.
- **Files:** how many arrived and how many megabytes. A file listed as **missing** was
  already gone from the old system's storage; it stays listed in the app but can't be opened.
- **Pictures:** how many were copied.

If the export or the rehearsal stops with an error, nothing has changed anywhere. Fix
what the message says (or send it to your developer) and run it again. The export can be
run as often as you like; it skips files it already has.

## Step 2: The move (choose a quiet moment; allow an hour)

1. **Tell everyone** EA Meet is moving, and from what time to stop using it. Anything
   written in the old system after the copy starts is not moved.
2. **Make the final copy and load it:**

```bash
cd /opt/ea-meet/server
runuser -u eameet -- node --env-file=/etc/ea-meet/old-system.env export-from-supabase.mjs --out /var/lib/ea-meet-move
systemctl stop ea-meet
runuser -u eameet -- node --env-file=/etc/ea-meet/env cli.mjs import-supabase /var/lib/ea-meet-move
systemctl start ea-meet
```

3. **Read the report** (also saved as `/var/lib/ea-meet-move/import-report.json`) the same
   way as in the rehearsal.
4. **Check it yourself** at your new address:
   - Sign in with your usual email and password. You are still the owner.
   - Open a busy channel and a direct message: the history is there, with reactions and replies.
   - Open a shared file and a picture.
   - Send a message, and start a call with a second device.
   - *Settings → Workspace:* everyone is listed under Members. Re-invite anyone the report
     listed as "invited, not finished".
5. **Tell everyone the new address.** They sign in once with their usual password.

## Step 3: Keep the old system as a fallback for a week

Don't close anything yet.

- Leave the Supabase project as it is, and don't merge this change into `main` yet: the
  old web address then still shows the old app with the old data.
- Ask people not to use the old address. To see whether anyone did, look at the newest
  message there (Supabase → *Table Editor* → `messages`, sorted by `created_at`).
- **To go back** during this week: tell people to use the old address again. Messages
  written on the new server in the meantime would not be in the old system, so decide
  quickly if something is wrong. (In testing, nothing was.)

## Step 4: Close the old system (after a week you are happy with)

1. Set `VITE_API_URL` to your address in `web/.env.production` and merge into `main`. The
   old web address then shows the same app, talking to your server (list that old address
   in `ALLOWED_ORIGINS` in `/etc/ea-meet/env`), or remove that Cloudflare site if you no
   longer want it. This is also what unlocks the first Windows release.
2. Delete the copy and the keys from the server. They hold everyone's messages, files and
   scrambled passwords:

```bash
rm -rf /var/lib/ea-meet-move /etc/ea-meet/old-system.env
```

3. In Supabase: **pause** the project first (*Project Settings → General*). Delete it
   when you are certain you will never need it. Deleting cannot be undone.
4. In GitHub → *Settings → Secrets and variables → Actions*, remove any secret whose name
   starts with `SUPABASE_`, and `BACKUP_PASSPHRASE`, if they were ever added.
5. In Supabase, also roll (replace) the database password and the secret key if you pause
   rather than delete, since they were typed into a file.
6. Ask your developer to delete this guide and the move tools from the repository.

## If you need to run the import again

The import only loads into an empty server. To empty a server you were only trying things
on (**this deletes everything on the new server**, never the old system):

```bash
systemctl stop ea-meet
sudo -u postgres psql -c "drop database ea_meet"
sudo -u postgres psql -c "create database ea_meet owner ea_meet encoding 'UTF8' template template0" -c "revoke all on database ea_meet from public"
rm -rf /var/lib/ea-meet/files /var/lib/ea-meet/public
systemctl start ea-meet      # creates the empty tables again
```

## How this was tested

`server/test/move.test.mjs` builds a small copy of the old system from its real database
files, fills it (people with and without passwords, messages with accents, emoji and
quotes, replies, reactions, a pinned message, files, a lost file, a deleted file, a call
with a note, a meeting, pictures), exports it, rehearses, imports, and then checks through
the running server that every row is identical, people sign in with their old passwords,
files and pictures open, and new messages, invites and calls work afterwards. It also
checks that a damaged copy is refused with nothing loaded.

Not tested, because it needs your real project: the connection to Supabase's own database
address and file storage. If the export can't connect or can't download, it says why and
nothing is changed.
