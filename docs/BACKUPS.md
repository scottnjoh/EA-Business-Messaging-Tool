# Backups and restore

Supabase's Free plan does not back up the database. Parley makes its own backup every
night, using a GitHub Action ([db-backup.yml](../.github/workflows/db-backup.yml)) that
costs nothing at this size.

- **What's saved:** the whole database. That covers accounts and password hashes, profiles,
  and later messages, groups and call history. It's the three-file dump Supabase documents
  (roles, schema and data).
- **When:** every day at 02:00 UTC. You can also run it at any time from
  GitHub → Actions → *Database backup* → *Run workflow*.
- **Where:** your Cloudflare R2 bucket, under `db/`, named like
  `parley-db-2026-12-10T0200Z.tar.gz.gpg`.
- **Encrypted:** each backup is encrypted with your `BACKUP_PASSPHRASE` (AES-256), so a
  leaked file is useless without it. **If you lose the passphrase, the backups can't be
  opened.** Keep it in your password manager.
- **Kept for:** 30 days. Older copies are deleted automatically. To change this, edit
  `RETENTION_DAYS` in the workflow.
- **If a backup fails:** GitHub emails you, and the run shows red under Actions.

**Not in these backups:** profile photos (Supabase Storage) and shared files (R2,
from module 4). R2 already stores files redundantly. These backups are for the
database, which is where a bad delete or a bad update would do the damage.

## One-time setup (about 15 minutes)

1. **R2 bucket.** In Cloudflare go to R2 → *Create bucket* and name it, for example,
   `parley-backups`. Keep it private, which is the default.
2. **R2 key.** Go to R2 → *Manage API tokens* → *Create API token*. Choose
   *Object Read & Write*, limited to that one bucket. Copy the *Access Key ID*, the
   *Secret Access Key* and your *Account ID*.
3. **Database address.** In Supabase go to *Connect* → *Session pooler* and copy the
   connection string. Put your database password in it. Use the session pooler, because
   GitHub's machines can't reach the direct address.
4. **Passphrase.** Make up a long passphrase and save it in your password manager.
5. **GitHub secrets.** In the repository go to *Settings* → *Secrets and variables* →
   *Actions* → *New repository secret*, and add these:

   | Secret | Value |
   |---|---|
   | `SUPABASE_DB_URL` | the session pooler connection string from step 3 |
   | `BACKUP_PASSPHRASE` | the passphrase from step 4 |
   | `R2_ACCOUNT_ID` | Cloudflare account ID |
   | `R2_ACCESS_KEY_ID` | from step 2 |
   | `R2_SECRET_ACCESS_KEY` | from step 2 |
   | `R2_BACKUP_BUCKET` | the bucket name, e.g. `parley-backups` |

6. Run *Database backup* once by hand and check that a file appears in the bucket.

The workflows run from the repository's default branch, so nightly runs start once
this file is on `main`.

## Restoring

A restore puts the data back as it was **when that backup was made**. Anything
created after it is lost, so choose the most recent good backup.

Parley restores into a **new, empty Supabase project**, which is the safe route Supabase
documents. Your broken project stays untouched until you've checked the restored one.

1. In Supabase, create a new project (free).
2. Copy its *Session pooler* connection string and save it as the GitHub secret
   `RESTORE_DB_URL`.
3. Go to GitHub → *Actions* → *Database restore* → *Run workflow*.
   - **backup:** leave `latest`, or paste a file name from the R2 bucket to go back further.
   - **confirm:** type `RESTORE`.
4. Wait for the green tick, usually a minute or two. The restore runs as one
   transaction, so if anything fails, nothing is half-written.
5. Point the app at the new project: update `VITE_SUPABASE_URL` and
   `VITE_SUPABASE_ANON_KEY` in Cloudflare Pages and redeploy. In the new project, set the
   same Auth settings as before (sign-ups off, site URL). Everyone is signed out, and
   they sign back in with their existing passwords.
6. Change `SUPABASE_DB_URL` to the new project, so nightly backups follow it.

**Test a restore once after setup**, and again every few months. A backup you've never
restored isn't proven.
