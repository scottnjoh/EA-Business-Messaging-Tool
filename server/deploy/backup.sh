#!/usr/bin/env bash
# Nightly backup of EA Meet: the whole database and every shared file and picture.
# Installed as a timer by docs/SERVER-SETUP.md; can also be run by hand:  sudo /opt/ea-meet/server/deploy/backup.sh
#
# Backups are kept in /var/backups/ea-meet for 14 days. A backup on the same machine does not
# help if the machine itself is lost. With Wasabi connected (deploy/setup-storage.sh),
# the database and the pictures are also stored there each night, in a bucket of their own, and shared files live there
# already, so they are not copied a second time on this disk.
# Another place, instead or as well: set BACKUP_COPY in
# /etc/ea-meet/backup.conf to a command that receives the backup folder as its last argument,
# for example:   BACKUP_COPY="rsync -a --delete -e ssh /var/backups/ea-meet/ backup@other-machine:ea-meet/"
# How to restore: docs/BACKUPS.md
set -euo pipefail
umask 077

DEST=/var/backups/ea-meet
DATA=/var/lib/ea-meet
KEEP_DAYS=14
DB=ea_meet
BACKUP_COPY=""
APP="${EA_MEET_APP:-/opt/ea-meet}"
ENV="${EA_MEET_ETC:-/etc/ea-meet}/env"
CONF="${EA_MEET_BACKUP_CONF:-/etc/ea-meet/backup.conf}"
[ -f "$CONF" ] && . "$CONF"

[ "$(id -u)" = 0 ] || { echo "Run this with sudo."; exit 1; }
STAMP="$(date +%Y-%m-%d_%H%M%S)"
mkdir -p "$DEST"
BUCKET=""
if [ -f "$ENV" ] && grep -qE '^WASABI_NAME=.' "$ENV"; then BUCKET=1; fi
storage() { (cd "$APP/server" && runuser -u eameet -- "$(command -v node)" --env-file="$ENV" cli.mjs "$@"); }

# 1. The database, as it is at one moment, in PostgreSQL's own compressed format.
runuser -u postgres -- pg_dump --format=custom "$DB" > "$DEST/db-$STAMP.dump.part"
# Make sure the file can be read back before calling it a backup.
pg_restore --list "$DEST/db-$STAMP.dump.part" > /dev/null
mv "$DEST/db-$STAMP.dump.part" "$DEST/db-$STAMP.dump"

# 2. Shared files and pictures. Each night gets its own complete folder, but a file that
#    did not change is stored only once (as a link to the night before), so this takes
#    little extra room.
LAST="$(ls -1d "$DEST"/files-2* 2>/dev/null | grep -v '\.part$' | tail -1 || true)"
rm -rf "$DEST/files-$STAMP.part"
WHAT="files public"
if [ -n "$BUCKET" ]; then
  # Files shared in the last minute go to the bucket now. Any that can't are copied here as before.
  if storage storage-sync; then WHAT="public"; else echo "Not every shared file is in the bucket yet, so the files are copied on this disk too."; fi
fi
for d in $WHAT; do
  [ -d "$DATA/$d" ] || continue
  mkdir -p "$DEST/files-$STAMP.part/$d"
  (cd "$DATA/$d" && find . -type d -print0) | while IFS= read -r -d '' dir; do mkdir -p "$DEST/files-$STAMP.part/$d/$dir"; done
  (cd "$DATA/$d" && find . -type f -print0) | while IFS= read -r -d '' f; do
    now="$DATA/$d/$f"; before="$LAST/$d/$f"; to="$DEST/files-$STAMP.part/$d/$f"
    # Same size and same time as last night: the same file. Link to it instead of copying.
    if [ -n "$LAST" ] && [ -f "$before" ] && [ "$(stat -c '%s %Y' "$now")" = "$(stat -c '%s %Y' "$before")" ]; then
      ln "$before" "$to"
    else
      cp -p "$now" "$to"
    fi
  done
done
mv "$DEST/files-$STAMP.part" "$DEST/files-$STAMP"

# 3. Remove backups older than KEEP_DAYS (always keeping the newest of each kind).
find "$DEST" -maxdepth 1 -name 'db-*.dump' -mtime +"$KEEP_DAYS" ! -name "db-$STAMP.dump" -delete
find "$DEST" -maxdepth 1 -type d -name 'files-*' -mtime +"$KEEP_DAYS" ! -name "files-$STAMP" -exec rm -rf {} +

# 4. A copy somewhere else, if set up.
if [ -n "$BUCKET" ]; then
  tar -czf "$DEST/pictures.part" -C "$DATA" public
  { storage storage-backup "db-$STAMP.dump" < "$DEST/db-$STAMP.dump" && storage storage-backup "pictures-$STAMP.tar.gz" < "$DEST/pictures.part"; } \
    || { rm -f "$DEST/pictures.part"; echo "Backup made on this server, but the copy in the bucket FAILED."; exit 2; }
  rm -f "$DEST/pictures.part"
fi
if [ -n "$BACKUP_COPY" ]; then
  eval "$BACKUP_COPY" || { echo "Backup made, but the copy elsewhere FAILED."; exit 2; }
fi
# The console shows when the last backup was (server/src/config.mjs, BACKUP_STAMP).
STAMP_FILE="${EA_MEET_BACKUP_STAMP:-/etc/ea-meet/last-backup}"
date -u +%Y-%m-%dT%H:%M:%SZ > "$STAMP_FILE" && chmod 644 "$STAMP_FILE"
echo "Backup done: $DEST/db-$STAMP.dump ($(du -h "$DEST/db-$STAMP.dump" | cut -f1)), $DEST/files-$STAMP ($(du -sh "$DATA" | cut -f1) of files)"
