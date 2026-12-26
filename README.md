# EA Business Messaging App

An internal, Slack-like business messaging app for the team.

## What it will do

- **Chat** in direct messages and groups
- **Audio calls**, one-to-one and group (no video)
- **File sharing**
- **Screen sharing** from computers
- **Groups / channels**

## Stack

| Piece | Choice |
|---|---|
| Web app | React + TypeScript + Vite, Tailwind mapped to the design tokens (`web/`) |
| Backend | EA Meet's own server (`server/`): sign-in, chat, live updates, call set-up, files and email. Plain Node.js, no outside libraries |
| Database | PostgreSQL. The tables and the rules for who may see what are in `server/db/migrations/` |
| File storage | A folder on the server's own disk |
| Email | MailerSend (invites, password resets, sign-in links) |
| Calls and screen share | Direct between devices (WebRTC); an optional relay for networks that block that |
| Hosting | Your own Linux server, behind Caddy: [docs/SERVER-SETUP.md](docs/SERVER-SETUP.md) |
| Windows app | Tauri 2 (`desktop/`), released through GitHub Releases |
| Later | Capacitor (iOS / Android) |

The design source of truth is `demo-ui/parley-demo.html` and `Parley-Demo-Interface.pdf`
in the project files. `web/src/styles/ea-meet.css` is that design's CSS, copied verbatim.

## Run it

Needs Node 20 or newer.

```powershell
cd web
npm install
npm run dev
```

Open http://localhost:5173. With no server address the app runs in **demo mode**:
everything stays in your browser. Sign in as `scotty@acme.com` with password
`eameet-demo1` (also amara@, daniel@, lea@, kofi@, priya@acme.com).

Other commands (in `web/`): `npm test` (unit and UI flow tests), `npm run typecheck`,
`npm run build` (static site in `web/dist`).

### With the real server on your own computer

Needs PostgreSQL 14 or newer and Node 22 or newer. Nothing else is installed: the server
has no dependencies.

1. Create a database (as in `server/deploy/create-db.sql`).
2. In `server/`, copy `deploy/env.example` to `.env`, set `DATABASE_URL`,
   `PUBLIC_URL=http://localhost:8787`, `APP_URL=http://localhost:5173`, `DATA_DIR=./data`,
   a `FILE_SECRET`, and `MAIL_MODE=file` (emails are then written to `data/outbox`
   instead of being sent).
3. `node --env-file=.env src/main.mjs` starts it and creates the tables.
   `node --env-file=.env cli.mjs create-owner you@example.com` makes the first account.
4. In `web/`, put `VITE_API_URL=http://localhost:8787` in `.env.local` and run `npm run dev`.

Server tests: `cd server && npm test` (they start their own temporary PostgreSQL).

## Backups

The server backs up the database and every shared file each night and keeps 14 days.
Where they are kept, how to keep a copy elsewhere, and how to restore:
[docs/BACKUPS.md](docs/BACKUPS.md).

**Platform console.** The owner's control room, a website of its own (`web/console`): clients and
their payments, activating and deactivating them, bringing new clients on board, activity, the
server's health, and moving versions from Development (`dev`) to Staging (`staging`) to
Production (`main`). Setup steps are in [docs/CONSOLE.md](docs/CONSOLE.md).

## Modules

| # | Module | Status |
|---|---|---|
| 1 | Sign-in, profiles, presence (online / away / offline) | Done |
| 2 | Chat: DMs, channels, typing, receipts, edit/delete, reactions, threads, search | Done |
| 3 | Groups: create/join/leave, admins, permissions | Done |
| 4 | Files: upload, preview, download, limits, safe handling | Done (setup: [docs/FILES.md](docs/FILES.md)) |
| 5 | Audio calls (1:1 and group), call screen with notes | Done (setup: [docs/CALLS.md](docs/CALLS.md)) |
| 6 | Screen sharing | Done (uses the same LiveKit setup as calls) |
| 7 | Meetings, Settings, Home, notifications | Done. Run migration 6 and deploy the `invite` function (JWT verification off; secrets ALLOWED_ORIGINS, INVITE_REDIRECT_URL) |
| 8 | Workspaces: the owner creates and names them; each has its own logo, people, admins, channels and meetings. Client companies register themselves on the public website ([docs/COMPANIES.md](docs/COMPANIES.md)). Password rule: 6+ characters with a capital, a small letter and a number | Done. Run migration 8 (setup: [docs/WORKSPACES.md](docs/WORKSPACES.md)) |

### Screens added beyond the design (same visual style)

- Reset password: "Forgot password?" request screen and "Choose a new password" screen.
- "Join your team": where an invited person sets their name and password.
- Profile panel (right-hand panel) to view anyone's profile and edit your own.
- Status menu on your card at the bottom of the sidebar (Active / Away / Profile / Sign out).
- Empty states for areas later modules fill.
- Workspaces (module 8): the workspace picture in place of the "P" opens a switcher; "Create a workspace"
  window; Settings -> Workspace (rename, picture, add and remove people, roles); and a "not in a workspace yet" screen.
- Thread panel (right-hand panel) for replies.
- Search window (Ctrl/⌘+K or "Search everything"), in the design's modal style.
- Message hover actions (react, reply, edit, delete) and a delete confirmation.
- Mobile layout uses the design's mobile Chats list and tab bar.
- Browse window to join public channels and groups (workspace admins can create channels there).
- Group and channel admin tools in the details panel: edit name and description, privacy,
  permissions, add and remove people, make or remove admins, mute, leave.
- "Only admins can post" setting (announcement-style groups); thread replies stay open.
- Mobile "Group info" screen with the same tools.
- File preview window (images and PDFs), and attachment cards while a file uploads in the composer.
- "Share in" picker on the Files page, which chooses the conversation that dropped files go to.
- Calls page (call history with Live now, All calls and Missed) and its call details panel
  with your notes; the same as a list on phones.
- Notes panel on the call screen (each note autosaves, has its time, private until shared).
- Incoming call card on desktop (phones use the design's full-screen incoming call screen).
- "Start a call" window from the sidebar, and "Add people to the call" window.
- "Return to call" bar on phones when a call is minimised.
- "Email me a sign-in link" on the sign-in screen, and a "Check your email" screen with a
  6-digit code box (see [docs/SIGN-IN.md](docs/SIGN-IN.md)).
- "Get EA Meet for Windows" card in the sidebar, and "Put EA Meet on your home screen" card
  on phones. EA Meet can be installed on phones from the browser (web app manifest).

### Design changes (to confirm)

- New screens: Settings (gear in the rail), Home dashboard, notifications list (bell). Meetings follows the design's d-meet screen. No dark theme (it would change the design).

- "Protected by end-to-end encryption" reads "Encrypted in transit", which is accurate.
- "Continue with company SSO" is hidden until SSO is set up.
- Light theme only, as in the design.
- Files page: the drop area says "Up to 25 MB per file" (the design said 2 GB, which
  doesn't fit the free storage). "Share" in the file details is "Show in chat".
  "Access" lists the conversation's members, who can view the file.
- Call screen controls follow the brief: Mute, Speaker, Share screen, Add people, Notes,
  Chat, End call (the design had Invite, Raise hand and Leave). The "Grid" and full-screen
  chips are left out, and "Back to chat" lets you keep talking while you chat.
- Phone call controls: Mute, Speaker, Add people, Notes, End call (phone browsers can't share
  screens); the call chat opens from the button next to the timer.
- Screen sharing: the design's annotation tools, live cursors and "Request control" are left
  out, because browsers can't let someone else draw on or control your screen. The
  presenter pill has "Stop sharing" for the presenter and a full-screen button for viewers.
  Phones can watch a shared screen but can't share their own (browsers don't allow it).
- The mobile "New group" screen leaves out the group photo camera badge until photos
  can be uploaded (module 4).

## Branches

- `main`: stable, reviewed code only
- `dev`: day-to-day work; changes reach `main` through pull requests

## Desktop app

EA Meet for Windows (Tauri 2) lives in `desktop/`. It bundles the build of `web/` and adds
Windows alerts, a tray icon with an unread badge, start with Windows, `eameet://` links,
a Save dialog and updates from GitHub Releases.

- [desktop/README.md](desktop/README.md): one-time setup, how to release a version, how updates work.
- [docs/INVOICES.md](docs/INVOICES.md): the invoices clients get by themselves, and checking their payments.
- [docs/LANGUAGES.md](docs/LANGUAGES.md): English and French, and how to add or change a translation.
- [docs/DESKTOP-USER-GUIDE.md](docs/DESKTOP-USER-GUIDE.md): what to send people (install, first sign-in, the Windows warning).

## Hosting

EA Meet runs on your own server: [docs/SERVER-SETUP.md](docs/SERVER-SETUP.md). The server
builds the web app itself at each update (`server/deploy/update.sh`).

`wrangler.jsonc` is only used if the web app is also served from Cloudflare. That build
refuses to run until `VITE_API_URL` in `web/.env.production` names your server, so it can
never publish the built-in demo in place of the real app. Never put a secret in
`web/.env.production`: everything in it ends up in the public web app.

Moving the existing data from the old hosted system: [docs/MOVING-FROM-SUPABASE.md](docs/MOVING-FROM-SUPABASE.md).
