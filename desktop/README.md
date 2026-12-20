# EA Meet for Windows

The desktop app is the EA Meet web app in its own window. It is built with
[Tauri 2](https://tauri.app) and uses WebView2, the Edge engine that is part of
Windows 10 and 11, so the installer is small (a few MB) and calls, video and screen
sharing work as they do in Edge. It uses the same Supabase project as the web app:
same accounts, same workspaces, same messages and files.

The screens are not copied: the installer bundles the build of `web/`, so every web
change is in the next desktop release automatically.

## What the desktop app adds

| | |
|---|---|
| Alerts | Windows notifications for new messages and incoming calls. Click one to open that chat. |
| Tray icon | EA Meet keeps running next to the clock when its window is closed, so calls still ring. A red dot on the icon and a number on the taskbar button show unread messages. Right-click the icon to quit. |
| Start with Windows | Optional. Settings -> Get the app -> "Start EA Meet when I sign in to Windows". It starts quietly in the tray. |
| One copy | Opening EA Meet again brings the running window forward. |
| `eameet://` links | Password-reset and sign-in emails asked for from the app open the app. Invite emails open the web page, which offers "Open this in the app". |
| Save dialog | Downloads ask where to save, starting in Downloads. |
| Screen sharing | Windows' picker: the whole screen or one window. |
| Microphone and camera | No browser-style question; Windows' own privacy switches still apply. |
| Updates | The app checks GitHub Releases, shows "EA Meet x.y.z is ready", and updates when the person presses "Update and restart". |

## One-time setup (owner)

Do these once, in this order. Steps 1 to 4 are on websites; nothing is installed on your PC.

1. **Make the installers downloadable.** This repository is private, and GitHub only lets
   signed-in members download from a private repository. So the "Get EA Meet for Windows"
   button and automatic updates need a public place. Choose one:
   - **A. Make this repository public** (simplest; GitHub Actions then also costs no
     minutes). *Settings -> General -> Danger Zone -> Change visibility -> Public.* Everyone
     can then read the code, its history, the pull requests and the Actions run pages.
     Before doing it:
     - Check that nothing secret was ever committed (the Supabase URL and publishable key
       in `web/.env.production` are meant to be public; they are in the web app already).
     - Know that the nightly database backup can no longer be kept on GitHub: in a public
       repository anyone signed in could download it, so the backup then needs Cloudflare
       R2 (see [docs/BACKUPS.md](../docs/BACKUPS.md)).
   - **B. Keep it private and use a second, public repository that only holds installers.**
     1. Create a public repository, for example `ea-meet-releases`, with a README.
     2. Create a token that may write to it: your GitHub profile picture -> *Settings ->
        Developer settings -> Personal access tokens -> Fine-grained tokens -> Generate new
        token*. Repository access: only that repository. Permissions: **Contents: Read and
        write**.
     3. In this repository: *Settings -> Secrets and variables -> Actions*. Under **Secrets**
        add `RELEASES_TOKEN` (the token). Under **Variables** add `DESKTOP_RELEASES_REPO`
        (for example `scottnjoh/ea-meet-releases`).
     4. In `web/.env.production`, set `VITE_DESKTOP_RELEASES_REPO` to the same name.
2. **Add the update key.** *Settings -> Secrets and variables -> Actions -> Secrets -> New
   repository secret*. Name: `TAURI_SIGNING_PRIVATE_KEY`. Value: the whole content of the
   key file. Installed copies only accept updates signed with this key, so keep a copy
   somewhere safe (a password manager). If it's ever lost, see "If the update key is lost".
3. **Supabase -> Authentication -> URL Configuration -> Redirect URLs:** add
   `eameet://auth-callback`. This lets password-reset and sign-in emails open the app.
   (Until it's added, those links open the web app instead, which still works.)
4. **Supabase -> Edge Functions -> invite -> Secrets:** add `http://tauri.localhost` to
   `ALLOWED_ORIGINS`, after a comma, for example
   `https://ea-meetingapp.business-management-app.workers.dev,http://tauri.localhost`.
   Without it, admins can't send invites from the desktop app (they still can from the web).
5. **Release the first version** (next section).

## Releasing a new version

1. Merge the changes you want into `main` (the release is built from the branch you pick).
2. On GitHub: **Actions -> Desktop app -> Run workflow**. Pick the branch, type the version
   (three numbers, higher than the last one, for example `0.3.0`) and press **Run workflow**.
3. Wait about 15 minutes. The run creates the release `desktop-v0.3.0` with two files:
   `EA-Meet-Windows-Setup.exe` (the installer) and `latest.json` (what installed copies read).
4. That's all. The web app's **Get EA Meet for Windows** button always downloads the latest
   release, and installed copies offer the update within a few hours (or straight away from
   Settings -> Get the app -> Check for updates).

Leave the version empty to make a **test installer** only: nothing is released, and the
installer is under the run's **Artifacts**. Pull requests that change `desktop/` do the same.

GitHub's free plan gives a private repository 2,000 Action minutes a month, and Windows
builds count double: one build uses about 30 of them. Public repositories are not charged.

## How updating works

- Each installer is signed in the release workflow with the update key. The matching public
  key is in `src-tauri/tauri.conf.json`; the app refuses anything not signed with it.
- The app reads `https://github.com/<repository>/releases/latest/download/latest.json`
  20 seconds after it opens and every 6 hours. If that lists a higher version, the sidebar
  shows **EA Meet x.y.z is ready**. Nothing happens until the person presses **Update and
  restart**; the card is hidden during a call.
- Updating takes a few seconds: EA Meet closes, a small progress window shows, and it opens
  again. People stay signed in.

### If the update key is lost

Updates for existing installs stop working. Make a new key on any PC with Node.js:

    cd desktop
    npm install
    npx tauri signer generate -w ea-meet-update.key

Put the content of `ea-meet-update.key` in the `TAURI_SIGNING_PRIVATE_KEY` secret (and the
password, if you chose one, in `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`), and the content of
`ea-meet-update.key.pub` in `plugins.updater.pubkey` in `src-tauri/tauri.conf.json`. Release
a new version and ask everyone to install it once by hand. Never commit the `.key` file.

## No code-signing certificate

A Windows code-signing certificate costs money every year, so the installer isn't signed
with one. The first time someone runs it, Windows SmartScreen shows **"Windows protected
your PC"**. They click **More info**, then **Run anyway**. It's needed once per download;
updates from inside the app don't show it. The user guide ([docs/DESKTOP-USER-GUIDE.md](../docs/DESKTOP-USER-GUIDE.md))
explains this with the rest of the first-time steps.

## How it's put together

    web/                     the React app (the only place screens live)
      src/lib/desktop.ts     the one helper that knows "desktop or browser?"
    desktop/
      src-tauri/src/main.rs  the Windows shell: tray, badge, Save dialog, eameet:// links
      src-tauri/tauri.conf.json   name, window, installer, update address and public key
      src-tauri/capabilities/     what the window may ask the shell to do
      scripts/collect-release.mjs names the installer and writes latest.json
    .github/workflows/desktop.yml builds and releases

The web app branches on `inDesktopApp()` in only these places: alerts and "is EA Meet in
front" (`notify.tsx`), the unread badge (`AppShell.tsx`), downloads (`Files.tsx`), where
email links return to (`supabaseBackend.ts`), the update card and Settings -> Get the app.
In a browser each helper does nothing, and the desktop code isn't even downloaded.

The npm packages `@tauri-apps/*` in `web/package.json` and the crates in
`src-tauri/Cargo.toml` are the two halves of the same thing. Update them together and keep
their versions matching.

## Building on your own PC (optional)

Needs Node.js 22, Rust (rustup.rs) and the Visual Studio C++ Build Tools.

    cd web && npm ci && npx vite build
    cd ../desktop && npm ci && npx tauri build --config "{\"bundle\":{\"createUpdaterArtifacts\":false}}"

The installer is in `desktop/src-tauri/target/release/bundle/nsis/`. For live development,
run `npm run dev` in `web/` and `npx tauri dev` in `desktop/`.

## Checking a release by hand

The parts below need a real Windows PC and can't be checked by the build:

1. Install on a clean Windows 10 or 11 PC (SmartScreen: More info -> Run anyway). Sign in.
2. Send messages both ways between the desktop app and the web app.
3. Audio call, video call and screen share (whole screen, then one window): desktop to web,
   and desktop to desktop. Repeat with one side on mobile data or another network, which
   uses the relay.
4. Upload a file, preview it, download it (the Save dialog opens) and delete it.
5. Minimise EA Meet, then send it a message from another account: a Windows alert shows,
   the tray icon gets its red dot and the taskbar button its number. Close the window, then
   call it: it rings and the window comes back.
6. Send an invite (open it in a browser, then "Open this in the app") and a password reset
   from the app's sign-in screen (the email link opens the app).
7. Install an older release, publish a newer one, and check "Update and restart".

## Not included

- **A code-signing certificate** (see above). It costs money.
- **Mac and Linux.** A Mac build needs an Apple Developer account ($99 a year) to be allowed
  to run without warnings. WebView on Linux can't share screens reliably.
- **An MSI installer.** The `.exe` installs for one person without administrator rights,
  which is what updates need. An MSI can be added if IT wants to deploy centrally.
