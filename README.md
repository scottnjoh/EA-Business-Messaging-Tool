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
| File storage | Cloudflare R2 (module 4) |
| STUN / TURN | Cloudflare Realtime (module 5) |
| Group calls and screen share (SFU) | LiveKit (modules 5 and 6) |
| Web hosting | Cloudflare Pages |
| Later | Tauri (Windows), Capacitor (iOS / Android) |

The design source of truth is `demo-ui/parley-demo.html` and `Parley-Demo-Interface.pdf`
in the project files. `web/src/styles/parley.css` is that design's CSS, copied verbatim.

## Run it

Needs Node 20 or newer.

```powershell
cd web
npm install
npm run dev
```

Open http://localhost:5173. With no Supabase keys the app runs in **demo mode**:
everything stays in your browser. Sign in as `scotty@acme.com` with password
`parley-demo1` (also amara@, daniel@, lea@, kofi@, priya@acme.com).

Other commands (in `web/`): `npm test` (unit and UI flow tests), `npm run typecheck`,
`npm run build` (static site in `web/dist`).

### With a real Supabase project (free tier)

1. Create a project at supabase.com.
2. In the SQL editor, run each file in `supabase/migrations/` in order (oldest first).
3. Authentication -> Sign In / Providers: turn **off** "Allow new users to sign up"
   (Parley is invite-only). Authentication -> URL Configuration: add your site URL.
4. Copy `web/.env.example` to `web/.env.local` and fill in `VITE_SUPABASE_URL` and
   `VITE_SUPABASE_ANON_KEY` (Project Settings -> API).
5. Optional demo people: set `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` and `DEMO_PASSWORD`
   in your shell and run `npm run seed`. Never put the service-role key in a `VITE_` variable.
6. Invite real people from Authentication -> Users -> Invite. The email link opens
   Parley's "Join your team" screen, where they set their name and password.

## Backups

The database is backed up every night to Cloudflare R2 and kept for 30 days, with a
one-click restore. Setup and restore steps are in [docs/BACKUPS.md](docs/BACKUPS.md).

## Modules

| # | Module | Status |
|---|---|---|
| 1 | Sign-in, profiles, presence (online / away / offline) | Done |
| 2 | Chat: DMs, channels, typing, receipts, edit/delete, reactions, threads, search | Done |
| 3 | Groups: create/join/leave, admins, permissions | Done |
| 4 | Files: upload, preview, download, limits, safe handling | Done (setup: [docs/FILES.md](docs/FILES.md)) |
| 5 | Audio calls (1:1 and group), call screen with notes | |
| 6 | Screen sharing | |

### Screens added beyond the design (same visual style)

- Reset password: "Forgot password?" request screen and "Choose a new password" screen.
- "Join your team": where an invited person sets their name and password.
- Profile panel (right-hand panel) to view anyone's profile and edit your own.
- Status menu on your card at the bottom of the sidebar (Active / Away / Profile / Sign out).
- Empty states for areas later modules fill.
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

### Design changes (to confirm)

- "Protected by end-to-end encryption" reads "Encrypted in transit", which is accurate.
- "Continue with company SSO" is hidden until SSO is set up.
- Light theme only, as in the design.
- Files page: the drop area says "Up to 25 MB per file" (the design said 2 GB, which
  doesn't fit the free storage). "Share" in the file details is "Show in chat".
  "Access" lists the conversation's members, who can view the file.
- The mobile "New group" screen leaves out the group photo camera badge until photos
  can be uploaded (module 4).

## Branches

- `main`: stable, reviewed code only
- `dev`: day-to-day work; changes reach `main` through pull requests
