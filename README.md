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
| Database, sign-in, live updates | Supabase (PostgreSQL, Auth, Realtime) (`supabase/`) |
| File storage | Supabase Storage, private `files` bucket (moved from R2 in migration 7) |
| Calls and screen share (WebRTC, with its own TURN relays) | LiveKit Cloud, free plan (modules 5 and 6) |
| Web hosting | Cloudflare Worker `ea-meetingapp` (static files, `wrangler.jsonc`) |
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

Open http://localhost:5173. With no Supabase keys the app runs in **demo mode**:
everything stays in your browser. Sign in as `scotty@acme.com` with password
`eameet-demo1` (also amara@, daniel@, lea@, kofi@, priya@acme.com).

Other commands (in `web/`): `npm test` (unit and UI flow tests), `npm run typecheck`,
`npm run build` (static site in `web/dist`).

### With a real Supabase project (free tier)

1. Create a project at supabase.com.
2. In the SQL editor, run each file in `supabase/migrations/` in order (oldest first).
3. Authentication -> Sign In / Providers: turn **off** "Allow new users to sign up"
   (EA Meet is invite-only). Authentication -> URL Configuration: add your site URL.
4. Copy `web/.env.example` to `web/.env.local` and fill in `VITE_SUPABASE_URL` and
   `VITE_SUPABASE_ANON_KEY` (Project Settings -> API).
5. Optional demo people: set `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` and `DEMO_PASSWORD`
   in your shell and run `npm run seed`. Never put the service-role key in a `VITE_` variable.
6. Invite real people from Authentication -> Users -> Invite. The email link opens
   EA Meet's "Join your team" screen, where they set their name and password.

## Backups

The database is backed up every night to Cloudflare R2 and kept for 30 days, with a
one-click restore. Setup and restore steps are in [docs/BACKUPS.md](docs/BACKUPS.md).

**Platform console.** The owner moves new versions from Development (`dev`) to Staging
(`staging`) to Production (`main`), sees what is waiting, keeps a release history, and can roll
back. It is its own website (`web/console`, served by the `ea-meet-console` Worker), separate
from the app. Setup steps are in [docs/CONSOLE.md](docs/CONSOLE.md).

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
| 8 | Workspaces: the owner creates and names them; each has its own logo, people, admins, channels and meetings. Invite-only. Password rule: 6+ characters with a capital, a small letter and a number | Done. Run migration 8 (setup: [docs/WORKSPACES.md](docs/WORKSPACES.md)) |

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
- [docs/DESKTOP-USER-GUIDE.md](docs/DESKTOP-USER-GUIDE.md): what to send people (install, first sign-in, the Windows warning).

## Hosting (Cloudflare Worker)

`wrangler.jsonc` makes the Cloudflare Worker **ea-meetingapp** build `web/` and serve it as
static files. Cloudflare rebuilds on every push to `main`. The public Supabase address and
publishable key are in `web/.env.production` (they are meant to be public; never put a
secret key there).

Files are stored in the private Supabase Storage bucket `files` (migration 7). The old R2
`files` Edge Function is no longer used.
