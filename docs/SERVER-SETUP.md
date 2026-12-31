# Running EA Meet on your own server

EA Meet runs on one small Linux server that you own. Nothing is rented from a hosted
backend service. The server holds four things:

| Part | What it does |
|---|---|
| **PostgreSQL** | The database: accounts, messages, groups, calls, meetings, notes |
| **EA Meet server** (`server/`) | Sign-in, chat, live updates, call set-up, files, email. One small program, no outside libraries |
| **A folder on disk** | Shared files and profile pictures (`/var/lib/ea-meet`) |
| **Caddy** | The web address, HTTPS (free, automatic), and the web app's pages |

Email goes out through your MailerSend account. Calls go directly between people's
devices; a relay is only used when two networks can't reach each other ([CALLS.md](CALLS.md)).

Already have data in the old hosted system? Do steps 1 to 9 here, **skip step 10**, and
then follow [MOVING-FROM-SUPABASE.md](MOVING-FROM-SUPABASE.md).

## What you need

- A Vultr server: **Cloud Compute, Shared CPU, 1 vCPU / 2 GB memory / 55 GB disk** is
  enough for a team of about five (see "How big a server" at the end). Choose
  **Ubuntu 24.04 LTS**.
- A web address for it, for example `meet.cm-ea.com`. A subdomain of a domain you
  already own is free.
- Your MailerSend account, with the sending domain verified.
- About an hour. Every command below is typed on the server.

Replace `meet.example.com` with your address everywhere.

## The quick way: one command

After step 1 below (the server exists and your address points at it), sign in to the
server and run:

```bash
curl -fsSL https://raw.githubusercontent.com/scottnjoh/EA-Business-Messaging-Tool/main/server/deploy/install.sh -o install.sh
```

```bash
sudo bash install.sh meet.example.com
```

It does steps 2 to 9 and 11 for you, asks for your MailerSend token (typed on the server,
not shown), and ends by saying what to do next. It is safe to run again if it stops part
way. The rest of this page is the same thing step by step, for reference.

## 1. Create the server and point the address at it

1. In Vultr, deploy the server with Ubuntu 24.04 LTS. Note its IP address.
2. Where your domain is managed, add an **A record**: name `meet`, value the server's
   IP address. (If Vultr gave the server an IPv6 address, you can add an AAAA record too.)
3. Sign in: `ssh root@meet.example.com`

## 2. Basic safety

```bash
apt-get update && apt-get -y upgrade
ufw allow OpenSSH && ufw allow 80/tcp && ufw allow 443/tcp && ufw --force enable
```

Add spare memory on disk (a "swap file"), so an update can never run the server out of memory:

```bash
fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
echo '/swapfile none swap sw 0 0' >> /etc/fstab
```

## 3. Install the software

All of it is free and open source.

```bash
apt-get install -y postgresql caddy git curl
curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
apt-get install -y nodejs
node --version      # must say v22 or newer
```

## 4. Users and folders

Two users without passwords: `eabuild` owns the code and builds it; `eameet` runs the
server and can write only to its data folder.

```bash
useradd --system --create-home --shell /usr/sbin/nologin eabuild
useradd --system --no-create-home --shell /usr/sbin/nologin eameet
mkdir -p /opt/ea-meet /var/lib/ea-meet /var/lib/ea-meet-downloads /etc/ea-meet
chown eabuild:eabuild /opt/ea-meet
chown eameet:eameet /var/lib/ea-meet && chmod 750 /var/lib/ea-meet
runuser -u eabuild -- git clone https://github.com/scottnjoh/EA-Business-Messaging-Tool.git /opt/ea-meet
```

## 5. The database

Make a long password, then create the database with it:

```bash
DBPASS=$(openssl rand -hex 24); echo "Database password: $DBPASS"
sudo -u postgres psql -v pw="'$DBPASS'" -f /opt/ea-meet/server/deploy/create-db.sql
```

Keep that password for the next step. The tables are created by the server itself the
first time it starts, and brought up to date at every update.

## 6. Settings

```bash
cp /opt/ea-meet/server/deploy/env.example /etc/ea-meet/env
chown root:eameet /etc/ea-meet/env && chmod 640 /etc/ea-meet/env
nano /etc/ea-meet/env
```

Fill in:

- `PUBLIC_URL` – your address, like `https://meet.example.com`
- `DATABASE_URL` – put the database password from step 5 in place of `PUT-THE-DATABASE-PASSWORD-HERE`
- `FILE_SECRET` – the output of `openssl rand -hex 32`
- `MAIL_FROM` and `MAILERSEND_API_TOKEN` – in MailerSend: *Integrations → API tokens →
  Create token*, "Sending access" is enough
- `TURNIX_API_TOKEN` – your relay token, if you use the relay ([CALLS.md](CALLS.md))

This file holds secrets. It lives only on the server: never put it in the repository, in
chat or in an email.

## 7. Start the server at boot

```bash
cp /opt/ea-meet/server/deploy/ea-meet.service /etc/systemd/system/
systemctl daemon-reload && systemctl enable ea-meet
```

## 8. The web address

```bash
cp /opt/ea-meet/server/deploy/Caddyfile /etc/caddy/Caddyfile
sed -i 's/meet\.example\.com/YOUR-ADDRESS-HERE/g' /etc/caddy/Caddyfile     # type your address
systemctl reload caddy
```

Caddy gets the HTTPS certificate by itself within a minute, and renews it.

**www as well:** in Cloudflare, add a record of type A for the same address with `www.` in front
(proxy status *DNS only*), then run this on the server. The certificate comes by itself, and
the www address leads to the normal one:

```bash
bash /opt/ea-meet/server/deploy/setup-www.sh
```

## 9. Build and start

```bash
FORCE=1 /opt/ea-meet/server/deploy/update.sh
```

This builds the web app (a minute or two the first time), starts the server and creates the
tables. Then check everything:

```bash
cd /opt/ea-meet/server
runuser -u eameet -- node --env-file=/etc/ea-meet/env cli.mjs check
runuser -u eameet -- node --env-file=/etc/ea-meet/env cli.mjs test-email you@example.com
```

Every line of the check should say `ok`, and the test email should arrive.

## 10. Your account (a fresh start only)

**Skip this if you are moving existing data** – your account comes over with it.

```bash
runuser -u eameet -- node --env-file=/etc/ea-meet/env cli.mjs create-owner you@example.com "Your Name"
```

It prints a one-time link. Open it, choose your password, and you are in as the owner.
Invite everyone else from inside the app (*Settings → Workspace → Add people*).

## 11. Backups

```bash
cp /opt/ea-meet/server/deploy/ea-meet-backup.* /etc/systemd/system/
systemctl daemon-reload && systemctl enable --now ea-meet-backup.timer
/opt/ea-meet/server/deploy/backup.sh        # make the first one now
```

Read [BACKUPS.md](BACKUPS.md) for where they are kept, how to keep a copy somewhere
else (important), and how to restore.

## Day to day

| To do this | Type this on the server |
|---|---|
| Update EA Meet to the newest version of the branch it follows (normally `main`) | `sudo /opt/ea-meet/server/deploy/update.sh` |
| See that it is running | `systemctl status ea-meet` |
| Read what the server wrote in the last hour | `journalctl -u ea-meet --since "1 hour ago"` |
| Restart it | `sudo systemctl restart ea-meet` |
| Set up email, or change the MailerSend token | `sudo /opt/ea-meet/server/deploy/setup-mail.sh` (it asks for the token and sends a test email first) |
| Someone can't get a password email | `cli.mjs password-link their@email` prints a one-time link to give them |
| Post your own note in #ea-meet-updates | `cli.mjs announce --message "Your note"` |

(`cli.mjs` commands are run as in step 9: `cd /opt/ea-meet/server`, then
`runuser -u eameet -- node --env-file=/etc/ea-meet/env cli.mjs ...`.)

An update takes the server away for two or three seconds. People's apps reconnect by
themselves and catch up on anything they missed. Updating posts the list of changes in
#ea-meet-updates, as before; a change with `[no announce]` in its description is left out.

### Automatic updates

The server can update itself. Turn it on once:

```bash
/opt/ea-meet/server/deploy/auto-update.sh on
```

Every five minutes it asks GitHub whether the branch it follows has a new version. If so, it
copies the database to `/var/backups/ea-meet/before-update.dump` and runs `update.sh`. A new
version is live within about ten minutes of a push.

- It waits while people are in a call.
- If a version can't be built, the running one stays, and it tries three times.
- If a version doesn't start, it goes back to the one before and doesn't try that one again.
- `auto-update.sh status` says whether it is on and what happened last; `auto-update.sh off`
  turns it off. Updating by hand still works.

Nothing on GitHub holds a key to the server: the server asks GitHub, never the other way
round. But whatever is pushed to that branch goes live, so turn on two-factor sign-in for
every GitHub account that can push to it.

Keep the server itself up to date about once a month: `apt-get update && apt-get -y upgrade`,
then `reboot` if it asks for one. Ubuntu installs security fixes by itself in between.

### If an update goes wrong

If the new code or the build fails, nothing changes: the code is put back and the version
that was running keeps running. If the
new version does not start, the script goes back to the one before it and says so. If you
want to go back later for another reason:

```bash
cd /opt/ea-meet && runuser -u eabuild -- git checkout THE-VERSION-YOU-WANT
cd web && runuser -u eabuild -- env HOME=/home/eabuild VITE_API_URL=/ npx vite build
systemctl restart ea-meet
```

With automatic updates on, turn them off first (`auto-update.sh off`), or the server moves
forward again. Database changes made by the newer version stay in place; they are written so the older
version keeps working with them.

## The desktop app and other web addresses

- The Windows app is built to talk to one server address. Before its first release, put
  your address in `web/.env.production` (`VITE_API_URL=https://meet.example.com`). The
  release job refuses to make a release without it. See [desktop/README.md](../desktop/README.md).
- The installer and its update feed can be served from this server: anything placed in
  `/var/lib/ea-meet-downloads` is reachable at `https://meet.example.com/downloads/`.
- If the web app is also opened from another address (for example the old Cloudflare
  address during the move), list that address in `ALLOWED_ORIGINS` in `/etc/ea-meet/env`.

## How big a server

Measured while testing, with PostgreSQL 16 and Node.js 22, five people signed in on two
devices each and sending 400 messages:

| | Memory |
|---|---|
| EA Meet server | about 60 MB (measured) |
| PostgreSQL | under 200 MB (measured) |
| Caddy and Ubuntu itself | about 300 MB (typical for these; not measured here) |
| **In use day to day** | **roughly 550 MB of 2,000 MB** |
| Building the web app during an update | about 450 MB more for a few seconds (measured, limited to one processor) |

- **Processor:** each message took about 3 thousandths of a second of server work in that
  test. A shared processor is slower than the test machine, but five people use a tiny
  fraction of it. Calls don't pass through the server unless the relay is your own.
- **Disk:** the system and software take about 8 GB. The rest (over 40 GB) is for shared
  files (25 MB each at most) and backups. The database stays small: a million messages is
  under 1 GB.
- **Network:** Vultr includes far more traffic a month than five people's chat and files use.

So the 1 vCPU / 2 GB / 55 GB plan is enough for about five people, and for several times
that. Look again if you run your own call relay for many relayed video calls at once, or
if shared files pass about 30 GB.
