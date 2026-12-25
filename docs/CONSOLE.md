# Platform console

The console is EA Meet's control room for the platform owner. It is its own website,
separate from the app (for example `https://console.meet.example.com`, after the setup
below). It has its own sign-in page, and only the owner (the first account) gets in, with
their EA Meet email and password. The app itself has no link to it.

Code moves through three lanes. Each lane is a branch of this repository:

| Lane | Branch | What it is |
| --- | --- | --- |
| Development | `dev` | Where new work lands first |
| Staging | `staging` | Where the owner tests before clients see it (made by the console the first time you use it) |
| Production | `main` | What the live app is updated from: `sudo /opt/ea-meet/server/deploy/update.sh` on the server |

For each lane the console shows the latest change and how many changes are waiting to move up.

- **Send to Staging** moves everything in Development into Staging.
- **Promote to Production** moves everything in Staging into Production (`main`). The live
  app changes when you then run the update on the server; that is also when
  #ea-meet-updates gets its post.
- **Release history** lists every move: version, from and to, who, when, the changes, and the result.
- **Roll back** puts a lane back exactly as it was before a release. The code history is kept, so
  nothing is lost. Database changes from that release stay in place.

Versions are named by date, for example `2026.12.22.1` (the first release on 22 Dec 2026).

## Setup (once)

The console is optional. Without it, nothing else changes: you update the server from
`main` as described in [SERVER-SETUP.md](SERVER-SETUP.md).

1. **Web address:** add a second A record, for example `console.meet`, pointing at the
   same server.
2. **GitHub token:** on GitHub, open *Settings → Developer settings → Personal access tokens →
   Fine-grained tokens → Generate new token*.
   - Repository access: *Only select repositories* → `EA-Business-Messaging-Tool`
   - Permissions → Repository → **Contents: Read and write**
   - Expiration: 1 year (set a reminder to renew it)
3. **Server settings:** in `/etc/ea-meet/env` set
   - `CONSOLE_URL=https://console.meet.example.com`
   - `GITHUB_TOKEN=` the token from step 2 (it stays on the server; never in the repository)
   - `STAGING_URL=` your staging address, if you have one
4. **Caddy:** in `/etc/caddy/Caddyfile`, remove the `#` signs from the console block at
   the bottom, put your console address in, and `systemctl reload caddy`.
5. **Build it:** `sudo FORCE=1 /opt/ea-meet/server/deploy/update.sh` (builds the console
   site as well, now that `CONSOLE_URL` is set).

To run the console on your own computer: `cd web`, `npm run dev:console`, and open
http://localhost:5174 (demo mode without a server address: scotty@acme.com, `eameet-demo1`).

## What to know

- **Database changes run by themselves.** When a move includes a file in
  `server/db/migrations/`, the console lists it. It is applied when the server is next
  updated; there is nothing to run by hand.
- **Staging** is a branch. To try it before clients see it, run a second small server (or
  your own computer) from the `staging` branch with its own database:
  `update.sh staging`. There is no staging server by default.
- If the two lanes changed the same lines, the move stops with "merge conflict" and is
  recorded as failed. A developer joins them by hand, then you try again.
