#!/usr/bin/env bash
# Puts a separate test copy of EA Meet on this server: its own address, database, files and
# accounts. Nothing in it can touch the real one. docs/CONSOLE.md
#
#   bash /opt/ea-meet/server/deploy/setup-instance.sh staging staging.meet.example.com
#   bash /opt/ea-meet/server/deploy/setup-instance.sh development dev.meet.example.com
#   bash /opt/ea-meet/server/deploy/setup-instance.sh staging off      # stop it (its data stays)
#
# A third word chooses the branch it follows; normally "staging" and "dev". The address must
# already point at this server. Safe to run again.
set -Eeuo pipefail
MAIN="${EA_MEET_APP:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)}"
MAIN_ENV="${EA_MEET_ETC:-/etc/ea-meet}/env"
. "$MAIN/server/deploy/sites.sh"
[ -f "$MAIN_ENV" ] || { echo "$MAIN_ENV is missing. Install EA Meet first (docs/SERVER-SETUP.md)."; exit 1; }

case "${1:-}" in
  staging)     TITLE=Staging;     PORT=8788; BRANCH=staging; KEY=STAGING_URL;     EXAMPLE=staging ;;
  development) TITLE=Development; PORT=8789; BRANCH=dev;     KEY=DEVELOPMENT_URL; EXAMPLE=dev ;;
  *) echo "Use: setup-instance.sh staging ADDRESS   or   setup-instance.sh development ADDRESS"; exit 1 ;;
esac
KIND="$1"
ADDRESS="${2:-}"
NAME="ea-meet-$KIND"
DB="ea_meet_$KIND"
APP="/opt/$NAME"; ETC="/etc/$NAME"; DATA="/var/lib/$NAME"; ENV="$ETC/env"
UNITS="${EA_MEET_UNITS:-/etc/systemd/system}"
as_build() { runuser -u eabuild -- env HOME=/home/eabuild "$@"; }
as_admin() { runuser -u postgres -- psql -q -v ON_ERROR_STOP=1 "$@"; }

if [ "$ADDRESS" = off ]; then
  systemctl disable --now "$NAME-update.timer" "$NAME" >/dev/null 2>&1 || true
  rm -f "$CADDY/ea-meet.d/$KIND.caddy"
  systemctl reload caddy || true
  save_settings "$MAIN_ENV" "$KEY" < /dev/null
  systemctl restart ea-meet
  echo "Done: $TITLE is off. Its code, database and files are still there; run this again with its address to bring it back."
  exit 0
fi

check_address "$ADDRESS" "$EXAMPLE.$(setting "$MAIN_ENV" PUBLIC_URL | sed 's:https*\://::; s:/.*::')"
FREE_MB="$(df -Pm /opt | awk 'NR==2{print $4}')"
[ -d "$APP" ] || [ "$FREE_MB" -ge 3000 ] || { echo "Only $FREE_MB MB of disk is free. A test copy needs about 3000 MB. Nothing was changed."; exit 1; }
trap 'echo; echo "This stopped at the step above. The real EA Meet is not affected. Fix what it says and run the same command again."' ERR

echo "== 1/6 The code"
REPO="$(as_build git -C "$MAIN" remote get-url origin)"
BRANCH="${3:-$BRANCH}"
has_server() { as_build git -C "$MAIN" fetch --quiet origin "$1" 2>/dev/null && as_build git -C "$MAIN" cat-file -e FETCH_HEAD:server/src/main.mjs 2>/dev/null; }
if ! has_server "$BRANCH"; then
  [ -z "${3:-}" ] || { echo "The branch \"$BRANCH\" does not exist or does not hold the EA Meet server."; exit 1; }
  FOLLOWS="$(cat "$(dirname "$MAIN_ENV")/branch" 2>/dev/null || echo main)"
  echo "The branch \"$BRANCH\" does not hold this version of EA Meet yet, so $TITLE follows \"$FOLLOWS\" for now, like the real one."
  echo "Later, switch it over with:  bash $APP/server/deploy/update.sh $BRANCH"
  BRANCH="$FOLLOWS"
fi
if [ ! -d "$APP/.git" ]; then
  mkdir -p "$APP"; chown eabuild:eabuild "$APP"
  as_build git clone --quiet --branch "$BRANCH" "$REPO" "$APP"
fi

echo "== 2/6 Its own database and settings"
mkdir -p "$ETC" "$DATA"
chown eameet:eameet "$DATA"; chmod 750 "$DATA"
if [ ! -f "$ENV" ]; then
  PASS="$(openssl rand -hex 24)"
  # The password goes in on standard input, never on a command line.
  if [ "$(as_admin -Atc "select 1 from pg_roles where rolname = '$DB'")" = 1 ]; then
    as_admin <<< "alter role $DB password '$PASS';"
  else
    as_admin <<< "create role $DB login password '$PASS' in role ea_user;"
  fi
  if [ "$(as_admin -Atc "select 1 from pg_database where datname = '$DB'")" != 1 ]; then
    as_admin -c "create database $DB owner $DB encoding 'UTF8' template template0"
    as_admin -c "revoke all on database $DB from public"
  fi
  (umask 027; {
    echo "# The settings of the $TITLE copy (setup-instance.sh). This file holds secrets."
    echo "PUBLIC_URL=https://$ADDRESS"
    echo "INSTANCE=$TITLE"
    echo "PORT=$PORT"
    echo "DB_POOL=3"
    echo "DATABASE_URL=postgres://$DB:$PASS@127.0.0.1:5432/$DB"
    echo "DATA_DIR=$DATA"
    echo "FILE_SECRET=$(openssl rand -hex 32)"
    # Email and the call relay are shared with the real one.
    grep -E '^(MAIL_FROM|MAILERSEND_API_TOKEN|SMTP_HOST|SMTP_PORT|SMTP_USER|SMTP_PASS|TURNIX_API_TOKEN|TURN_URLS|TURN_SECRET|STUN_URLS)=' "$MAIN_ENV" || true
    echo "MAIL_FROM_NAME=EA Meet ($TITLE)"
  } > "$ENV.new")
  mv "$ENV.new" "$ENV"
else
  echo "PUBLIC_URL=https://$ADDRESS" | save_settings "$ENV" PUBLIC_URL
fi
chown root:eameet "$ENV"; chmod 640 "$ENV"
echo "$BRANCH" > "$ETC/branch"

echo "== 3/6 It starts with the machine"
sed -e "s/ea-meet/$NAME/g" -e "s/^Description=.*/Description=EA Meet server ($TITLE)/" -e 's/^MemoryMax=.*/MemoryMax=350M/' "$APP/server/deploy/ea-meet.service" > "$UNITS/$NAME.service"
systemctl daemon-reload
systemctl enable "$NAME" >/dev/null 2>&1

echo "== 4/6 Building it (a few minutes)"
update_now "$APP/server/deploy/update.sh" "$BRANCH"
if [ "$(as_admin -At -d "$DB" -c 'select count(*) from app.users')" = 0 ]; then
  # Nobody registers a real company in a test copy by accident.
  as_admin -d "$DB" -c 'update app.platform_settings set signup_open = false'
fi

echo "== 5/6 Web address and HTTPS"
sed -n "/^meet\.example\.com {/,/^}/p" "$APP/server/deploy/Caddyfile" \
  | sed -e "s/meet\.example\.com/$ADDRESS/; s:/opt/ea-meet/:$APP/:; s:127\.0\.0\.1\:8787:127.0.0.1\:$PORT:; s:^\(\t*\)-Server:\1X-Robots-Tag \"noindex, nofollow\"\n&:" \
  | add_site "$KIND"
wait_for "https://$ADDRESS/api/health"

echo "== 6/6 Automatic updates, and the button in the console"
bash "$APP/server/deploy/auto-update.sh" on
echo "$KEY=https://$ADDRESS" | save_settings "$MAIN_ENV" "$KEY"
systemctl restart ea-meet

echo
echo "Done: $TITLE is at https://$ADDRESS and follows the branch \"$BRANCH\"."
if [ "$(as_admin -At -d "$DB" -c 'select count(*) from app.users')" = 0 ]; then
  echo "It has no accounts yet. Make yours (it prints a link to choose a password), with your own email and name:"
  echo "  cd $APP/server && runuser -u eameet -- node --env-file=$ENV cli.mjs create-owner YOUR-EMAIL \"YOUR NAME\""
fi
