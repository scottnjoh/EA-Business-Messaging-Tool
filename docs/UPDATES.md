# #ea-meet-updates

Every workspace has a **#ea-meet-updates** channel. Each time changes reach `main` (which
is also when the live app updates), a message there lists what's new, one line per
change, taken from the commit titles. Everyone gets the usual new-message alert. Only
admins can post in the channel; members can reply in threads.

## Setup (once)

1. In Supabase **SQL Editor**, run `supabase/migrations/20261221000013_app_updates.sql`.
   It creates the channel in every workspace with a welcome post.
2. Add the GitHub secrets `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`
   (see [BACKUPS.md](BACKUPS.md), step 4; the backup uses the same two).

## Day to day

- Nothing to do: push to `main` and the note is posted.
- To leave a change out, put `[no announce]` in its commit message.
- To post your own note: GitHub → *Actions* → *Announce update* → *Run workflow*, and
  type the message.
