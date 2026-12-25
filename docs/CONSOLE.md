# Platform console

The console is EA Meet's control room for the platform owner, like Odoo.sh. It is its own
website, separate from the app: https://ea-meet-console.business-management-app.workers.dev
(after setup step 6). It has its own sign-in page, and only the owner (the first account) gets in,
with their EA Meet email and password. The app itself has no link to it.

Code moves through three lanes. Each lane is a branch of this repository:

| Lane | Branch | What it is |
| --- | --- | --- |
| Development | `dev` | Where new work lands first |
| Staging | `staging` | Where the owner tests before clients see it (made by the console the first time you use it) |
| Production | `main` | The live app. Cloudflare rebuilds it a minute or two after every change |

For each lane the console shows the latest change and how many changes are waiting to move up.

- **Send to Staging** moves everything in Development into Staging.
- **Promote to Production** moves everything in Staging into Production. #ea-meet-updates gets a post.
- **Release history** lists every move: version, from and to, who, when, the changes, and the result.
- **Roll back** puts a lane back exactly as it was before a release. The code history is kept, so
  nothing is lost. Database changes from that release stay in place.

Versions are named by date, for example `2026.12.22.1` (the first release on 22 Dec 2026).

## Setup (once)

1. **Database:** in Supabase, open **SQL Editor** and run
   `supabase/migrations/20261222000014_console.sql`. It creates the release history.
2. **GitHub token:** on GitHub, open *Settings → Developer settings → Personal access tokens →
   Fine-grained tokens → Generate new token*.
   - Repository access: *Only select repositories* → `EA-Business-Messaging-Tool`
   - Permissions → Repository → **Contents: Read and write**
   - Expiration: 1 year (set a reminder to renew it)
   Copy the token.
3. **Supabase secrets:** in Supabase, open **Edge Functions → Secrets** and add
   - `GITHUB_TOKEN` = the token from step 2
   - `PRODUCTION_URL` = `https://ea-meetingapp.business-management-app.workers.dev`
   - `STAGING_URL` = the staging address from step 5 (add it later)
4. **Server function:** in Supabase, open **Edge Functions → Deploy a new function**, name it
   `console`, paste `supabase/functions/console/index.ts`, and deploy. Then open its
   settings and turn **Enforce JWT verification** off (it checks the caller itself).
5. **Staging website (optional, recommended):** in Cloudflare, open the `ea-meetingapp`
   Worker → **Settings → Build → Branch control** and turn on builds for non-production
   branches. After the first Send to Staging, Cloudflare builds the `staging` branch and
   shows its preview link under **Deployments**. Put that link in `STAGING_URL` (step 3).

6. **Console website:** in Cloudflare, open **Workers & Pages → Create → Import a repository**,
   pick `EA-Business-Messaging-Tool`, and set:
   - Project name: `ea-meet-console`
   - Build command: `npm run build:console`
   - Deploy command: `npx wrangler deploy --config wrangler.console.jsonc`
   - Under *Advanced settings → Build variables*, add `VITE_SUPABASE_URL` and
     `VITE_SUPABASE_ANON_KEY` with the same values as the `ea-meetingapp` Worker
     (its **Settings → Build → Variables and secrets**).
   Then **Create and deploy**.
7. **Let the console website talk to Supabase:** in Supabase, open **Edge Functions → Secrets**
   and set `ALLOWED_ORIGINS` again (Supabase can't show the old value, so type the whole list):
   `https://ea-meetingapp.business-management-app.workers.dev,https://ea-meet-console.business-management-app.workers.dev,http://tauri.localhost`
   (the last one is the Windows desktop app; leave it out and admins can't send invites
   from the desktop app).
   Save.

To run the console on your own computer: `cd web`, `npm run dev:console`, and open
http://localhost:5174 (demo mode without Supabase keys: scotty@acme.com, `eameet-demo1`).

## What to know

- **Database changes are not run by the console yet.** When a move includes a file in
  `supabase/migrations/`, the console lists it; run it in the SQL Editor as before.
- **Staging uses the live database for now.** Until EA Meet moves to its own Vultr server,
  the staging website talks to the same Supabase database as production. Test with care, and
  run database changes once, when you are ready for both.
- **Server functions** (call tokens, files, invite, console) are redeployed by hand in
  Supabase when the console says they changed.
- If the two lanes changed the same lines, the move stops with "merge conflict" and is
  recorded as failed. A developer joins them by hand, then you try again.
