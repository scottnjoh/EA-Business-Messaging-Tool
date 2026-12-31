#!/usr/bin/env bash
# Automatic updates: every five minutes the server looks for a new version of the branch it
# follows and, if there is one, runs update.sh by itself.
#
#   sudo /opt/ea-meet/server/deploy/auto-update.sh on       # turn it on
#   sudo /opt/ea-meet/server/deploy/auto-update.sh off      # turn it off
#   sudo /opt/ea-meet/server/deploy/auto-update.sh status   # is it on, and what happened last?
#
# Nothing on GitHub can sign in to this server: the server asks GitHub, never the other way
# round. But whatever is pushed to the branch goes live, so protect the GitHub account.
# It waits while people are in a call and copies the database first. A version that does not
# start is taken back at once and not tried again; one that could not be built (perhaps the
# internet was away) is tried three times.
set -Eeuo pipefail

APP="${EA_MEET_APP:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)}"
NAME="$(basename "$APP")"   # ea-meet, or a test copy such as ea-meet-staging
ETC="${EA_MEET_ETC:-/etc/$NAME}"
UNITS="${EA_MEET_UNITS:-/etc/systemd/system}"
BACKUPS="${EA_MEET_BACKUPS:-/var/backups/$NAME}"
DB="$(grep -E '^DATABASE_URL=' "$ETC/env" 2>/dev/null | head -1 | sed 's:.*/::; s:?.*::' || true)"; DB="${DB:-ea_meet}"
FAILED="$ETC/auto-update-failed"   # the version that didn't work, and how often it was tried
LAST="$ETC/auto-update-last"       # one line about the last automatic update

[ "$(id -u)" = 0 ] || { echo "Run this with sudo."; exit 1; }
BRANCH="$(cat "$ETC/branch" 2>/dev/null || echo main)"
as_build() { runuser -u eabuild -- env HOME=/home/eabuild "$@"; }
note() { echo "$(date -u '+%Y-%m-%d %H:%M UTC'): $*" | tee "$LAST"; }

run() {
  local now new port calls tries code
  now="$(as_build git -C "$APP" rev-parse HEAD)"
  new="$(as_build git -C "$APP" ls-remote origin "refs/heads/$BRANCH" | cut -f1)" || new=""
  [ -n "$new" ] || { echo "Could not reach GitHub, or the branch \"$BRANCH\" is not there. Trying again later."; return 0; }
  [ "$new" != "$now" ] || return 0
  tries="$(sed -n "s/^$new //p" "$FAILED" 2>/dev/null || true)"; tries="${tries:-0}"
  [ "$tries" -lt 3 ] || return 0

  port="$(grep -E '^PORT=' "$ETC/env" | head -1 | cut -d= -f2- || true)"
  calls="$(curl -fsS --max-time 10 "http://127.0.0.1:${port:-8787}/api/health" 2>/dev/null | sed -n 's/.*"calls":\([0-9]*\).*/\1/p' || true)"
  if [ "${calls:-0}" -gt 0 ]; then echo "A new version is ready. Waiting: people are in a call."; return 0; fi

  echo "New version $new. Copying the database first."
  mkdir -p "$BACKUPS" && chmod 700 "$BACKUPS"
  if ! (umask 077; runuser -u postgres -- pg_dump --format=custom "$DB" > "$BACKUPS/before-update.dump.part"); then
    rm -f "$BACKUPS/before-update.dump.part"
    note "Did not update to $new: the database could not be copied first. Trying again in five minutes."
    return 1
  fi
  mv "$BACKUPS/before-update.dump.part" "$BACKUPS/before-update.dump"

  code=0
  bash "$APP/server/deploy/update.sh" "$BRANCH" || code=$?
  if [ "$code" = 4 ]; then echo "Trying again in five minutes."; return 0; fi
  if [ "$code" = 0 ]; then
    rm -f "$FAILED"
    note "Updated to $(as_build git -C "$APP" rev-parse HEAD)."
  else
    tries=$((tries + 1)); [ "$code" != 3 ] || tries=3
    echo "$new $tries" > "$FAILED"
    if [ "$tries" -lt 3 ]; then note "The update to $new FAILED (try $tries of 3). Trying again in five minutes."
    else note "The update to $new FAILED and is not tried again. The next version will be; to retry this one, run update.sh."; fi
    return 1
  fi
}

case "${1:-status}" in
  on)
    for u in service timer; do sed "s/ea-meet/$NAME/g" "$APP/server/deploy/ea-meet-update.$u" > "$UNITS/$NAME-update.$u"; done
    systemctl daemon-reload
    systemctl enable --now $NAME-update.timer
    echo "Automatic updates are ON. New versions of \"$BRANCH\" go live within about ten minutes."
    ;;
  off)
    systemctl disable --now $NAME-update.timer
    echo "Automatic updates are OFF. Update by hand with: sudo $APP/server/deploy/update.sh"
    ;;
  status)
    if systemctl is-enabled --quiet "$NAME-update.timer" 2>/dev/null; then echo "Automatic updates: ON"; else echo "Automatic updates: OFF"; fi
    echo "Branch:  $BRANCH"
    echo "Version: $(as_build git -C "$APP" rev-parse HEAD)"
    echo "Last:    $(cat "$LAST" 2>/dev/null || echo 'no automatic update yet')"
    echo "Details: journalctl -u $NAME-update -n 50"
    ;;
  run) run ;;
  *) echo "Use: auto-update.sh on | off | status"; exit 1 ;;
esac
