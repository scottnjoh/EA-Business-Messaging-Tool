#!/usr/bin/env bash
# Installs EA Meet on a new Ubuntu server in one go: software, database, settings, HTTPS,
# the web app, the server itself and nightly backups. Safe to run again: it keeps what is
# already there (settings, database, files) and only adds what is missing.
#
#   sudo bash install.sh meet.example.com            # your web address, already pointing at this server
#   sudo bash install.sh meet.example.com staging    # from another branch than "main"
#
# It asks for your MailerSend token (typed on the server, never shown, never sent anywhere
# but into /etc/ea-meet/env). The same steps by hand: docs/SERVER-SETUP.md
set -Eeuo pipefail

ADDRESS="${1:-}"
BRANCH="${2:-main}"
REPO="${EA_MEET_REPO:-https://github.com/scottnjoh/EA-Business-Messaging-Tool.git}"
APP=/opt/ea-meet
ETC=/etc/ea-meet
DATA=/var/lib/ea-meet
ENV=$ETC/env

say() { printf '\n== %s\n' "$*"; }
[ "$(id -u)" = 0 ] || { echo "Run this as root (sudo bash install.sh your.address)."; exit 1; }
echo "$ADDRESS" | grep -Eq '^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$' \
  || { echo "Give your web address, in small letters, without https://  Example:  sudo bash install.sh meet.example.com"; exit 1; }
command -v apt-get >/dev/null || { echo "This installer is for Ubuntu (or Debian). See docs/SERVER-SETUP.md for the steps by hand."; exit 1; }
trap 'echo; echo "The install stopped at the step above. Nothing is lost: fix what it says and run the same command again."' ERR
export DEBIAN_FRONTEND=noninteractive

say "1/9 Software (PostgreSQL, Caddy, Git, Node.js)"
apt-get update -q
apt-get install -y -q postgresql caddy git curl ufw openssl ca-certificates
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 22 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y -q nodejs
fi
echo "Node.js $(node --version), $(psql --version)"

say "2/9 Firewall and spare memory"
ufw allow OpenSSH >/dev/null && ufw allow 80/tcp >/dev/null && ufw allow 443/tcp >/dev/null && ufw --force enable >/dev/null
if [ -z "$(swapon --show --noheadings)" ]; then
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

say "3/9 Users and folders"
id eabuild >/dev/null 2>&1 || useradd --system --create-home --shell /usr/sbin/nologin eabuild
id eameet >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin eameet
mkdir -p "$APP" "$DATA" /var/lib/ea-meet-downloads "$ETC"
chown eabuild:eabuild "$APP"
chown eameet:eameet "$DATA" && chmod 750 "$DATA"

say "4/9 The code ($BRANCH)"
if [ ! -d "$APP/.git" ]; then
  runuser -u eabuild -- env HOME=/home/eabuild git clone --quiet --branch "$BRANCH" "$REPO" "$APP"
fi
[ -f "$APP/server/src/main.mjs" ] || { echo "The branch \"$BRANCH\" does not hold the EA Meet server yet. Run again with the branch that does."; exit 1; }

say "5/9 Database and settings"
systemctl enable --now postgresql >/dev/null 2>&1 || true
HAVE_ROLE="$(runuser -u postgres -- psql -Atc "select 1 from pg_roles where rolname = 'ea_meet'")"
if [ ! -f "$ENV" ]; then
  DBPASS="$(openssl rand -hex 24)"
  if [ "$HAVE_ROLE" = 1 ]; then
    runuser -u postgres -- psql -q -v pw="'$DBPASS'" <<< "alter role ea_meet password :pw;"
  else
    runuser -u postgres -- psql -q -v pw="'$DBPASS'" -f "$APP/server/deploy/create-db.sql"
  fi
  MAILTOKEN=""; TURNIX=""
  if [ -r /dev/tty ]; then
    echo "Paste your MailerSend API token and press Enter (it is not shown). Press Enter alone to add it later:"
    read -rs MAILTOKEN < /dev/tty || true
    echo "Paste your Turnix relay token if you use one, or press Enter to skip:"
    read -rs TURNIX < /dev/tty || true
  fi
  case "$MAILTOKEN" in *[!A-Za-z0-9._-]*) echo "The MailerSend token had unexpected characters; add it by hand in $ENV."; MAILTOKEN="";; esac
  case "$TURNIX" in *[!A-Za-z0-9._-]*) echo "The relay token had unexpected characters; add it by hand in $ENV."; TURNIX="";; esac
  umask 027
  sed -e "s|^PUBLIC_URL=.*|PUBLIC_URL=https://$ADDRESS|" \
      -e "s|PUT-THE-DATABASE-PASSWORD-HERE|$DBPASS|" \
      -e "s|^FILE_SECRET=.*|FILE_SECRET=$(openssl rand -hex 32)|" \
      -e "s|^MAILERSEND_API_TOKEN=.*|MAILERSEND_API_TOKEN=$MAILTOKEN|" \
      -e "s|^TURNIX_API_TOKEN=.*|TURNIX_API_TOKEN=$TURNIX|" \
      "$APP/server/deploy/env.example" > "$ENV"
  umask 022
  echo "Settings written to $ENV"
else
  [ "$HAVE_ROLE" = 1 ] || { echo "$ENV exists but the database does not. Move $ENV away and run this again."; exit 1; }
  echo "Keeping the settings already in $ENV"
fi
chown root:eameet "$ENV" && chmod 640 "$ENV"
echo "$BRANCH" > "$ETC/branch"

say "6/9 The server starts with the machine"
cp "$APP/server/deploy/ea-meet.service" /etc/systemd/system/
cp "$APP/server/deploy/ea-meet-backup.service" "$APP/server/deploy/ea-meet-backup.timer" /etc/systemd/system/
systemctl daemon-reload
systemctl enable ea-meet >/dev/null 2>&1

say "7/9 Web address and HTTPS (https://$ADDRESS)"
if [ -f /etc/caddy/Caddyfile ] && ! grep -q "EA Meet" /etc/caddy/Caddyfile; then cp /etc/caddy/Caddyfile "/etc/caddy/Caddyfile.before-ea-meet"; fi
mkdir -p /etc/caddy/ea-meet.d
sed "s/meet\.example\.com/$ADDRESS/g" "$APP/server/deploy/Caddyfile" > /etc/caddy/Caddyfile
caddy validate --config /etc/caddy/Caddyfile >/dev/null 2>&1 || { echo "Caddy does not accept its config:"; caddy validate --config /etc/caddy/Caddyfile || true; exit 1; }
systemctl enable caddy >/dev/null 2>&1
systemctl reload caddy 2>/dev/null || systemctl restart caddy

say "8/9 Building the web app and starting EA Meet"
FORCE=1 bash "$APP/server/deploy/update.sh" "$BRANCH"

say "9/9 Nightly backups"
systemctl enable --now ea-meet-backup.timer >/dev/null 2>&1
bash "$APP/server/deploy/backup.sh" || echo "(the first backup failed; see docs/BACKUPS.md)"

say "Check"
cd "$APP/server"
runuser -u eameet -- node --env-file="$ENV" cli.mjs check || true
HERE="$(ip -4 route get 1.1.1.1 2>/dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p')"
THERE="$(getent ahostsv4 "$ADDRESS" | awk 'NR==1{print $1}')"
echo
if [ -n "$HERE" ] && [ "$HERE" = "$THERE" ]; then
  echo "EA Meet is installed. Open https://$ADDRESS  (the HTTPS certificate arrives within a minute)."
else
  echo "EA Meet is installed, but $ADDRESS does not point at this server yet (it shows \"${THERE:-nothing}\", this server is ${HERE:-unknown})."
  echo "Add an A record for it with this server's IP address. HTTPS starts by itself a few minutes after that."
fi
ACCOUNTS="$(runuser -u postgres -- psql -At -d ea_meet -c 'select count(*) from app.users' 2>/dev/null || echo 0)"
if [ "$ACCOUNTS" = 0 ] && [ -r /dev/tty ]; then
  echo
  echo "Your own account. Type your email address and press Enter to start fresh today."
  echo "(Bringing the existing data over first instead? Press Enter alone and follow docs/MOVING-FROM-SUPABASE.md)"
  OWNER=""; OWNER_NAME=""
  read -r OWNER < /dev/tty || true
  if [ -n "$OWNER" ]; then
    echo "Your name, as people will see it:"
    read -r OWNER_NAME < /dev/tty || true
    runuser -u eameet -- node --env-file="$ENV" cli.mjs create-owner "$OWNER" "${OWNER_NAME:-Owner}" \
      || echo "That did not work. Try again with:  cd $APP/server && runuser -u eameet -- node --env-file=$ENV cli.mjs create-owner you@example.com \"Your Name\""
    echo
    echo "Open the link above in your browser to choose your password."
  fi
elif [ "$ACCOUNTS" = 0 ]; then
  cat <<NEXT

Next, ONE of these:
  A fresh start - make your own account (it prints a link to choose your password):
     cd $APP/server && runuser -u eameet -- node --env-file=$ENV cli.mjs create-owner you@example.com "Your Name"
  Bringing the existing data over - do NOT create an account; follow docs/MOVING-FROM-SUPABASE.md
NEXT
fi
