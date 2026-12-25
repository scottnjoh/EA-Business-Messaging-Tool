#!/usr/bin/env bash
# Updates EA Meet on this server to the newest version of its branch:
# fetches the code, builds the web app, restarts the server (which brings the database up to
# date by itself) and posts "what's new" in #ea-meet-updates.
#
#   sudo /opt/ea-meet/server/deploy/update.sh            # the branch this server follows (normally "main")
#   sudo /opt/ea-meet/server/deploy/update.sh staging    # switch to another branch, and follow it from now on
#
# If anything fails before the switch, nothing changes: the code is put back and the version
# that was running keeps running.
set -Eeuo pipefail

ETC="${EA_MEET_ETC:-/etc/ea-meet}"
APP="${EA_MEET_APP:-/opt/ea-meet}"
ENV="$ETC/env"
BUILD_USER=eabuild   # owns the code and builds it; the server itself (user "eameet") can't change its own code
NODE_MEM=1024        # megabytes the build may use (the machine has 2 GB)

[ "$(id -u)" = 0 ] || { echo "Run this with sudo."; exit 1; }
[ -f "$ENV" ] || { echo "Missing $ENV (see server/deploy/env.example)."; exit 1; }
BRANCH="${1:-$(cat "$ETC/branch" 2>/dev/null || echo main)}"
setting() { grep -E "^$1=" "$ENV" | head -1 | cut -d= -f2- || true; }
PUBLIC_URL="$(setting PUBLIC_URL | sed 's:/*$::')"
CONSOLE_URL="$(setting CONSOLE_URL)"
PORT="$(setting PORT)"; PORT="${PORT:-8787}"
[ -n "$PUBLIC_URL" ] || { echo "PUBLIC_URL is not set in $ENV."; exit 1; }
as_build() { runuser -u "$BUILD_USER" -- env HOME="/home/$BUILD_USER" "$@"; }

cd "$APP"
BEFORE="$(as_build git rev-parse HEAD)"
BEFORE_BRANCH="$(as_build git rev-parse --abbrev-ref HEAD)"
STAGE=fetch
put_back() {
  code=$?
  if [ "$code" -ne 0 ] && [ "$STAGE" = build ]; then
    echo "== That failed, so nothing was changed: the version that was running keeps running."
    cd "$APP"
    rm -rf web/dist.new web/dist-console.new
    if [ "$BEFORE_BRANCH" = HEAD ]; then as_build git checkout --quiet --force --detach "$BEFORE"
    else as_build git checkout --quiet --force -B "$BEFORE_BRANCH" "$BEFORE"; fi
  fi
  exit "$code"
}
trap put_back EXIT

echo "== Fetching $BRANCH"
as_build git fetch --quiet origin "$BRANCH"
AFTER="$(as_build git rev-parse FETCH_HEAD)"
as_build git cat-file -e "$AFTER:server/src/main.mjs" 2>/dev/null \
  || { echo "The branch \"$BRANCH\" does not hold the EA Meet server yet, so this server can't run from it. Nothing was changed."; exit 1; }
if [ "$BEFORE" = "$AFTER" ] && [ -d "$APP/web/dist" ] && [ "${FORCE:-}" != 1 ]; then
  echo "Already up to date ($AFTER). Nothing to do. (FORCE=1 rebuilds anyway.)"
  exit 0
fi
STAGE=build
as_build git checkout --quiet --force -B "$BRANCH" "$AFTER"

echo "== Checking the new server code"
for f in server/src/*.mjs server/cli.mjs; do as_build node --check "$f"; done

echo "== Building the web app"
cd "$APP/web"
as_build npm ci --no-audit --no-fund
# "/" = the app talks to the same address it is served from.
as_build env VITE_API_URL=/ NODE_OPTIONS="--max-old-space-size=$NODE_MEM" npx vite build --outDir dist.new --emptyOutDir
grep -rqsF "/auth/sign-in" dist.new/assets || { echo "The build does not look right."; exit 1; }
if [ -n "$CONSOLE_URL" ]; then
  as_build env VITE_API_URL="$PUBLIC_URL" NODE_OPTIONS="--max-old-space-size=$NODE_MEM" npx vite build --config vite.console.config.ts --outDir dist-console.new --emptyOutDir
fi

echo "== Switching over"
STAGE=switch
# Swap the folders in one step each, so nobody is ever served half a web app.
if [ -d dist ]; then rm -rf dist.old; mv dist dist.old; fi
mv dist.new dist
rm -rf dist.old
if [ -d dist-console.new ]; then
  if [ -d dist-console ]; then rm -rf dist-console.old; mv dist-console dist-console.old; fi
  mv dist-console.new dist-console
  rm -rf dist-console.old
fi
echo "$BRANCH" > "$ETC/branch"

echo "== Restarting the server (it updates the database by itself)"
systemctl restart ea-meet
OK=0
for _ in $(seq 1 30); do
  if curl -fsS "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1; then OK=1; break; fi
  sleep 1
done
if [ "$OK" != 1 ]; then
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
echo "Done: EA Meet is now at $AFTER (branch $BRANCH)."
