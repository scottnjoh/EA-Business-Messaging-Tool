# Backups and restore

Your server makes its own backup every night. Set-up is step 11 of
[SERVER-SETUP.md](SERVER-SETUP.md).

- **What's saved:** the whole database (accounts, messages, groups, calls, meetings,
  notes) and every shared file and picture.
- **When:** every night at 02:17, server time. By hand at any time:
  `sudo /opt/ea-meet/server/deploy/backup.sh`
- **Where:** `/var/backups/ea-meet` on the server. `db-DATE.dump` is the database;
  `files-DATE/` is the files as they were that night.
- **Kept for:** 14 days. A file that didn't change is stored only once across all the
  nights, so the file backups take little more room than the files themselves.
- **Deleted by mistake?** A file deleted in the app stays on the server's disk for a day
  and in the backups for 14 days.
- **Did it run?** `systemctl list-timers ea-meet-backup.timer` shows the last and next
  run; `journalctl -u ea-meet-backup -n 20` shows what it said.

## Keep a copy somewhere else (important)

A backup on the same server does not help if the server itself is lost or deleted.
Choose at least one:

0. **Wasabi** (recommended once you have a bucket): run
   `bash /opt/ea-meet/server/deploy/setup-storage.sh` ([FILES.md](FILES.md)). Each night the
   database and the pictures are stored in the bucket under `backups/`, for 14 days. Shared files
   live in the bucket already. If the copy fails, the console shows an old "last backup".

1. **Vultr automatic backups** (paid: about 20% of the server's price, so about $2 a month
   on the $10 plan). One switch in the Vultr panel: *Server → Backups → Enable*. Vultr
   then keeps whole-server copies outside the server. Simplest.
2. **Copy the backup folder to another machine you own** each night. Create
   `/etc/ea-meet/backup.conf` with one line; the backup runs it after each backup:

   ```
   BACKUP_COPY="rsync -a --delete -e ssh /var/backups/ea-meet/ backup@other-machine:ea-meet/"
   ```

   (Needs `apt-get install -y rsync` and an SSH key from the server to that machine.)
3. **Download it to your own computer** now and then:
   `scp -r root@meet.example.com:/var/backups/ea-meet ./ea-meet-backup`

The backups are not encrypted: they hold everyone's messages and files. Keep copies only
where you would keep the server's own password.

## Restore

Restoring replaces what is on the server with the night you choose. Anything written
after that night is lost, so first make a backup of how things are now
(`sudo /opt/ea-meet/server/deploy/backup.sh`).

```bash
ls /var/backups/ea-meet                       # choose a night, e.g. 2026-12-24_021700
NIGHT=2026-12-24_021700

systemctl stop ea-meet
sudo -u postgres psql -c "drop database ea_meet"
sudo -u postgres psql -c "create database ea_meet owner ea_meet encoding 'UTF8' template template0" -c "revoke all on database ea_meet from public"
sudo -u postgres pg_restore --dbname=ea_meet --exit-on-error < /var/backups/ea-meet/db-$NIGHT.dump

rm -rf /var/lib/ea-meet/files /var/lib/ea-meet/public
cp -a /var/backups/ea-meet/files-$NIGHT/. /var/lib/ea-meet/
chown -R eameet:eameet /var/lib/ea-meet
systemctl start ea-meet
```

**With a Wasabi bucket** there is no `files` folder in the backup, so leave the shared files where
they are: replace the `rm` line by `rm -rf /var/lib/ea-meet/public`. The app fetches files from the bucket.

Everyone stays signed in, and the app shows that night's messages and files.

**On a brand-new server** (the old one is gone): do steps 1 to 9 of
[SERVER-SETUP.md](SERVER-SETUP.md) with the same address, copy your backup folder to
`/var/backups/ea-meet`, and then run the restore commands above.

If your backups are in the bucket, first connect it with `setup-storage.sh`, then list and fetch
them (as root, in `/opt/ea-meet/server`):

```bash
runuser -u eameet -- node --env-file=/etc/ea-meet/env cli.mjs storage-list
runuser -u eameet -- node --env-file=/etc/ea-meet/env cli.mjs storage-get db-$NIGHT.dump > /var/backups/ea-meet/db-$NIGHT.dump
```

This round trip was tested (without a bucket): backup, a second backup, restore into an empty database and
data folder, then sign in, read the messages, download the file byte for byte, and send a
new message.
