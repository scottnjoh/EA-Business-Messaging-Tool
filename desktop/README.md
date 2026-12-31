# EA Meet for Windows

The desktop app is the EA Meet web app in its own window. It is built with
[Tauri 2](https://tauri.app) and uses WebView2, the Edge engine that is part of
Windows 10 and 11, so the installer is small (a few MB) and calls, video and screen
sharing work as they do in Edge. It talks to the same EA Meet server as the web app:
same accounts, same workspaces, same messages and files.

The screens are not copied: the installer bundles the build of `web/`, so every web
change is in the next desktop release automatically.

## What the desktop app adds

| | |
|---|---|
| Alerts | Windows notifications for new messages and incoming calls. Click one to open that chat. |
| Tray icon | EA Meet keeps running next to the clock when its window is closed, so calls still ring. A red dot on the icon and a number on the taskbar button show unread messages. Right-click the icon to quit. |
| Small call window | During a call, a small window with Mute, Open call and hang up stays on top when you use another program. Settings -> Calls and audio switches it off. |
| Start with Windows | Optional. Settings -> Get the app -> "Start EA Meet when I sign in to Windows". It starts quietly in the tray. |
| One copy | Opening EA Meet again brings the running window forward. |
| `eameet://` links | Invite and password-reset emails open a web page that offers "Open this in the app". For a sign-in email, type its 6-digit code into the app. |
| Save dialog | Downloads ask where to save, starting in Downloads. |
| Screen sharing | Windows' picker: the whole screen or one window. |
| Microphone and camera | No browser-style question; Windows' own privacy switches still apply. |
| Updates | The app checks GitHub Releases, and installs new versions by itself when nobody is using it. |

## One-time setup (owner)

**The first release waits until EA Meet runs on your own server**
([docs/SERVER-SETUP.md](../docs/SERVER-SETUP.md)), because the installer has the server's
address built in. Then do these once, in this order.

1. **Tell the app where the server is.** In `web/.env.production` set
   `VITE_API_URL=https://meet.example.com` (your address). The release job refuses to make
   a release without it. Nothing needs changing on the server: it always accepts the
   desktop app.
2. **Add the update key.** On GitHub: *Settings -> Secrets and variables -> Actions ->
   Secrets -> New repository secret*. Name: `TAURI_SIGNING_PRIVATE_KEY`. Value: the whole
   content of the key file. Installed copies only accept updates signed with this key, so
   keep a copy somewhere safe (a password manager). If it's ever lost, see "If the update
   key is lost".
3. **Decide where installers are downloaded from.**
   - *GitHub Releases (works today).* This repository is public, so the "Get EA Meet for
     Windows" button and automatic updates download straight from its Releases page.
     Being public also means everyone can read the code and its history: never commit a
     secret.
   - *Your own server.* Anything placed in `/var/lib/ea-meet-downloads` on the server is
     served at `https://meet.example.com/downloads/`. To use it, set
     `VITE_DOWNLOAD_WINDOWS=https://meet.example.com/downloads/EA-Meet-Windows-Setup.exe`
     in `web/.env.production`, change the update address in
     `desktop/src-tauri/tauri.conf.json` to `https://meet.example.com/downloads/latest.json`,
     and after each release copy the installer, its `.sig` file and `latest.json` from the
     release into that folder. This is not automated yet.
4. **Release the first version** (next section).

## Releasing a new version

**It happens by itself.** Every push that changes `web/` or `desktop/` on the branch the
server follows builds the installer and releases it as version `0.3.<run number>`, in about
15 minutes. The server picks up the same push by itself
([docs/SERVER-SETUP.md](../docs/SERVER-SETUP.md)), so one push updates the web app and the
desktop app. The branch is named under `branches` (and in the `if` below it) in
`.github/workflows/desktop.yml`. If the server ever follows another branch, change it there too.

Each release has two files: `EA-Meet-Windows-Setup.exe` (the installer) and `latest.json`
(what installed copies read). The download inside the web app always gives the latest one.

Without the update key (One-time setup, step 2) nothing is released: the run only makes a
**test installer**, under its **Artifacts**.

By hand: **Actions -> Desktop app -> Run workflow**. Pick the branch and type a version
higher than the latest release, or leave it empty for a test installer.

This repository is public, so these builds use none of GitHub's paid minutes. (A private
repository gets 2,000 free minutes a month, and one Windows build uses about 30 of them.)

## How updating works

- Each installer is signed in the release workflow with the update key. The matching public
  key is in `src-tauri/tauri.conf.json`; the app refuses anything not signed with it.
- The app reads `https://github.com/<repository>/releases/latest/download/latest.json`
  20 seconds after it opens and every half hour. If that lists a higher version, it installs
  it by itself once EA Meet has not been in front for two minutes, with no call on and
  nothing half-written. A copy that was in the tray stays in the tray.
- Until then the sidebar shows **EA Meet x.y.z is ready**, with **Update and restart** for
  people who don't want to wait.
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
the update card and Settings -> Get the app.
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
