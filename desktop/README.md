# EA Meet desktop app

The desktop app is the EA Meet web app in a native window, built with
[Tauri 2](https://tauri.app). On Windows it uses the built-in WebView2 (Edge), so the
installer is small. Calls, screen sharing and file downloads work as in Edge.

## What people see

1. In the web app, the sidebar card **Get EA Meet for Windows** -> **Download for Windows**.
2. They run `EA-Meet-Windows-Setup.exe`. It installs for that person only, so no
   administrator rights are needed, and adds EA Meet to the Start menu.
3. On the sign-in screen they choose **Email me a sign-in link**, then type the 6-digit
   code from the email (the link itself opens in the browser, so the app uses the code).

## Building the installer (no local setup needed)

The GitHub Action in `.github/workflows/desktop.yml` builds it on GitHub's computers:

1. On GitHub, open **Settings -> Secrets and variables -> Actions -> Variables** and add
   `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_WORKSPACE_NAME` and
   `VITE_PUBLIC_URL` (the public values only).
2. Open **Actions -> Desktop app -> Run workflow** (pick the `dev` branch).
3. When it finishes (about 10-15 minutes the first time), download **EA-Meet-Windows-Setup**
   from the run's Artifacts.
4. Put `EA-Meet-Windows-Setup.exe` where the web app serves downloads: either
   `web/public/downloads/` before deploying, or upload it (for example to R2) and set
   `VITE_DOWNLOAD_WINDOWS` to its address. The sidebar card turns on by itself once the
   file is there.

Also add `http://tauri.localhost` to the `ALLOWED_ORIGINS` secret of the `call-token` and
file functions, so calls and files work from the desktop app.

## Building on your own PC (optional)

Needs Rust (rustup.rs) and the Visual Studio C++ Build Tools. Then:

    cd web && npx vite build
    cd ../desktop && npm install && npx tauri build

## Not done yet (needs your OK)

- **Code signing.** Without a certificate, Windows SmartScreen shows "Windows protected
  your PC" the first time; people click **More info -> Run anyway**. A certificate
  removes that and costs money each year.
- **Mac.** A Mac build needs an Apple Developer account ($99/year) to be signed and
  notarised, or macOS blocks it.
- **Auto-update.** Tauri can update the app by itself; that needs a signing key and a
  place to publish updates.
