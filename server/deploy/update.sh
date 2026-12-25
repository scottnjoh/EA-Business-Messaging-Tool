#!/usr/bin/env bash
# Updates EA Meet on this server to the newest version of a branch (default: main):
# fetches the code, builds the web app, restarts the server (which brings the database up to
# date by itself) and posts "what's new" in #ea-meet-updates.
#
#   sudo /opt/ea-meet/server/deploy/update.sh            # the newest "main"
#   sudo /opt/ea-meet/server/deploy/update.sh staging    # another branch
#
# If the build fails, nothing changes: the running version keeps running.
set -euo pipefail

BRANCH="${1:-main}"
APP=/opt/ea-meet
ENV=/etc/ea-meet/env
BUILD_USER=eabuild   # owns the code and builds it; the server itself (user "eameet") can't change its own code
NODE_MEM=1024        # megabytes the build may use (the machine has 2 GB)

[ "$(id -u)" = 0 ] || { echo "Run this with sudo."; exit 1; }
[ -f "$ENV" ] || { echo "Missing $ENV (see server/deploy/env.example)."; exit 1; }
PUBLIC_URL="$(grep -E '^PUBLIC_URL=' "$ENV" | head -1 | cut -d= -f2- | sed 's:/*$::')"
CONSOLE_URL="$(grep -E '^CONSOLE_URL=' "$ENV" | head -1 | cut -d= -f2- || true)"
[ -n "$PUBLIC_URL" ] || { echo "PUBLIC_URL is not set in $ENV."; exit 1; }
PORT="$(grep -E '^PORT=' "$ENV" | head -1 | cut -d= -f2- || true)"; PORT="${PORT:-8787}"
as_build() { runuser -u "$BUILD_USER" -- env HOME="/home/$BUILD_USER" "$@"; }

cd "$APP"
BEFORE="$(as_build git rev-parse HEAD)"
echo "== Fetching $BRANCH"
as_build git fetch --quiet origin "$BRANCH"
as_build git checkout --quiet -B "$BRANCH" "origin/$BRANCH"
AFTER="$(as_build git rev-parse HEAD)"
if [ "$BEFORE" = "$AFTER" ] && [ -d "$APP/web/dist" ] && [ "${FORCE:-}" != 1 ]; then
  echo "Already up to date ($AFTER). Nothing to do. (FORCE=1 rebuilds anyway.)"
  exit 0
fi

echo "== Checking the new server code"
for f in server/src/*.mjs server/cli.mjs; do as_build node --check "$f"; done

echo "== Building the web app"
cd "$APP/web"
as_build npm ci --no-audit --no-fund
# "/" = the app talks to the same address it is served from.
as_build env VITE_API_URL=/ NODE_OPTIONS="--max-old-space-size=$NODE_MEM" npx vite build --outDir dist.new --emptyOutDir
grep -rqsF "/auth/sign-in" dist.new/assets || { echo "The build does not look right; keeping the old version."; rm -rf dist.new; exit 1; }
if [ -n "$CONSOLE_URL" ]; then
  as_build env VITE_API_URL="$PUBLIC_URL" NODE_OPTIONS="--max-old-space-size=$NODE_MEM" npx vite build --config vite.console.config.ts --outDir dist-console.new --emptyOutDir
fi

echo "== Switching over"
# Swap the folders in one step each, so nobody is ever served half a web app.
[ -d dist ] && mv dist dist.old
mv dist.new dist
rm -rf dist.old
if [ -d dist-console.new ]; then
  [ -d dist-console ] && mv dist-console dist-console.old
  mv dist-console.new dist-console
  rm -rf dist-console.old
fi

echo "== Restarting the server (it updates the database by itself)"
systemctl restart ea-meet
for i in $(seq 1 30); do
  if curl -fsS "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1; then OK=1; break; fi
  sleep 1
done
if [ "${OK:-}" != 1 ]; then
  echo "The server did not come back. See why with:  journalctl -u ea-meet -n 50"
  echo "The version before this update was $BEFORE (docs/SERVER-SETUP.md, \"If an update goes wrong\")."
  exit 1
fi

if [ "$BRANCH" = main ] && [ "$BEFORE" != "$AFTER" ]; then
  echo "== Posting what's new"
  cd "$APP/server"
  # The server's user reads the list of changes from the code folder, which the build user owns.
  runuser -u eameet -- env GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=safe.directory GIT_CONFIG_VALUE_0="$APP" \
    node --env-file="$ENV" cli.mjs announce --from "$BEFORE" --to "$AFTER" || echo "(could not post the update note; the update itself is done)"
fi
echo "Done: EA Meet is now at $AFTER."
