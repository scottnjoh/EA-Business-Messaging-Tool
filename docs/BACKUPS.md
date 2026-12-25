# Backups and restore

Supabase's Free plan does not back up anything. EA Meet makes its own backup every
night with a GitHub Action ([db-backup.yml](../.github/workflows/db-backup.yml)).
Keeping the backup on GitHub is free and needs no card, but it only works while the
repository is private. **The repository is public now, so backups need Cloudflare R2**
(see "Where" and the R2 note below) until they are moved somewhere else.

- **What's saved:** the whole database (accounts, profiles, messages, groups, calls,
  meetings, notes) and every stored file (profile photos and shared files).
- **When:** every day at 02:00 UTC (03:00 in Douala). You can also run it any time from
  GitHub → *Actions* → *Database backup* → *Run workflow*.
- **Where:** on GitHub, attached to each run (open the run → *Artifacts*), named like
  `ea-meet-backup-2026-12-17T0200Z.tar.gz.gpg`. This only happens while the repository is
  **private**. In a public repository anyone signed in to GitHub could download a run's
  Artifacts, so the backup then refuses to keep a copy on GitHub: it goes to Cloudflare R2
  only (below), and fails with a clear message if R2 isn't set up.
- **Encrypted:** with your `BACKUP_PASSPHRASE` (AES-256). **If you lose the passphrase,
  the backups can't be opened.** Keep it in your password manager.
- **Kept for:** 30 days (`RETENTION_DAYS` in the workflow). GitHub's free plan has 500 MB
  of space for these; if the backups ever grow past that, add Cloudflare R2 (below).
- **If a backup fails:** GitHub emails you, and the run shows red under *Actions*.

## One-time setup (about 10 minutes)

1. **Database address.** In Supabase press **Connect** (top of the project) → *Session
   pooler* and copy the connection string. Replace `[YOUR-PASSWORD]` with your database
   password. (Forgot it? *Project Settings → Database → Reset database password*.)
2. **Server key.** In Supabase go to *Project Settings → API Keys* and copy the
   **secret** key (or the legacy `service_role` key).
3. **Passphrase.** Make up a long passphrase and save it in your password manager.
4. **GitHub secrets.** In the repository go to *Settings → Secrets and variables →
   Actions → New repository secret* and add each of these. Type them only there, never
   in chat or in the code.

   | Secret | Value |
   |---|---|
   | `SUPABASE_DB_URL` | the connection string from step 1 |
   | `BACKUP_PASSPHRASE` | the passphrase from step 3 |
   | `SUPABASE_URL` | `https://<your project>.supabase.co` |
   | `SUPABASE_SERVICE_ROLE_KEY` | the key from step 2 (also used for #ea-meet-updates) |

5. Go to *Actions → Database backup → Run workflow*. After a green tick, the run page
   shows the backup under *Artifacts*.

**Optional extra copy in Cloudflare R2** (R2 asks for a card): add `R2_ACCOUNT_ID`,
`R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` and `R2_BACKUP_BUCKET`, and each backup is also
copied there.

**Opening a backup on your own computer:** download it from the run's *Artifacts*, unzip,
then `gpg --decrypt ea-meet-backup-....tar.gz.gpg | tar -xz` (gpg comes with Git for
Windows). You get `roles.sql`, `schema.sql`, `data.sql` and a `storage` folder.

## Restoring

A restore puts the data back as it was **when that backup was made**. Anything
created after it is lost, so choose the most recent good backup.

EA Meet restores into a **new, empty Supabase project**, which is the safe route Supabase
documents. Your broken project stays untouched until you've checked the restored one.

1. In Supabase, create a new project (free).
2. Copy its *Session pooler* connection string and save it as the GitHub secret
   `RESTORE_DB_URL`.
3. Go to GitHub → *Actions* → *Database restore* → *Run workflow*.
   - **backup:** leave `latest`, or give the number at the end of an older backup run's
     page address to go back further.
   - **confirm:** type `RESTORE`.
4. Wait for the green tick, usually a minute or two. The restore runs as one
   transaction, so if anything fails, nothing is half-written.
5. Point the app at the new project: update `VITE_SUPABASE_URL` and
   `VITE_SUPABASE_ANON_KEY` in Cloudflare Pages and redeploy. In the new project, set the
   same Auth settings as before (sign-ups off, site URL). Everyone is signed out, and
   they sign back in with their existing passwords.
6. Upload the files from the backup's `storage` folder into the new project's buckets
   (same bucket names and folders).
7. Change `SUPABASE_DB_URL`, `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` to the new
   project, so nightly backups follow it.

**Test a restore once after setup**, and again every few months. A backup you've never
restored isn't proven.
