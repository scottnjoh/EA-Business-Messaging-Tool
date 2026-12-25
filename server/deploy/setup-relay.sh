#!/usr/bin/env bash
# Sets up your own call relay (coturn, free) on this server, so calls also connect between
# networks that block direct calls (mobile data, some offices):
#
#   bash /opt/ea-meet/server/deploy/setup-relay.sh        # set up, or repair
#   bash /opt/ea-meet/server/deploy/setup-relay.sh off    # stop using it
#
# EA Meet only starts using the relay after a test on this server worked. docs/CALLS.md
set -Eeuo pipefail

ETC="${EA_MEET_ETC:-/etc/ea-meet}"
APP="${EA_MEET_APP:-/opt/ea-meet}"
CONF="${EA_MEET_TURN_CONF:-/etc/turnserver.conf}"
ENV="$ETC/env"
[ "$(id -u)" = 0 ] || { echo "Run this as root."; exit 1; }
[ -f "$ENV" ] || { echo "$ENV is missing. Install EA Meet first (docs/SERVER-SETUP.md)."; exit 1; }
setting() { grep -E "^$1=" "$ENV" | tail -1 | cut -d= -f2- || true; }
umask 077
NEW=""
trap 'rm -f "$NEW"' EXIT

# Same owner and permissions; the old settings are only replaced by a complete new file.
save_env() { # the new lines, if any, on standard input
  NEW="$(mktemp "$ETC/env.XXXXXX")"
  grep -vE '^(TURN_URLS|TURN_SECRET)=' "$ENV" > "$NEW" || true
  cat >> "$NEW"
  chown --reference="$ENV" "$NEW"
  chmod --reference="$ENV" "$NEW"
  mv "$NEW" "$ENV"
}
ports() { # allow | delete allow
  for p in 3478/tcp 3478/udp 49160:49999/udp; do ufw "$@" "$p" >/dev/null || true; done
}

if [ "${1:-}" = off ]; then
  save_env < /dev/null
  systemctl restart ea-meet
  systemctl disable --now coturn >/dev/null 2>&1 || true
  ports delete allow
  echo "Done: the call relay is off."
  exit 0
fi
[ -z "${1:-}" ] || { echo "Use it without anything after it, or with: off"; exit 1; }

ADDRESS="$(setting PUBLIC_URL | sed -E 's#^https?://##; s#[:/].*$##')"
IP="$(getent ahostsv4 "$ADDRESS" | awk 'NR==1 {print $1}' || true)"
[ -n "$IP" ] || { echo "The address $ADDRESS does not point anywhere yet. Nothing was changed."; exit 1; }
if ! ip -4 -o addr show scope global | awk '{print $4}' | cut -d/ -f1 | grep -Fxq "$IP"; then
  echo "$ADDRESS points to $IP, which is not this server's own address. In Cloudflare, the address"
  echo "must be set to \"DNS only\" (grey cloud). Nothing was changed."
  exit 1
fi

if ! command -v turnserver >/dev/null; then
  echo "== Installing the relay (coturn)"
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -q >/dev/null
  apt-get install -y -q coturn >/dev/null
fi

echo "== Setting it up for $ADDRESS ($IP)"
SECRET="$(setting TURN_SECRET)"
case "$SECRET" in ""|*[!A-Za-z0-9]*) SECRET="$(openssl rand -hex 32)";; esac
[ ! -f "$CONF" ] || [ -f "$CONF.before-ea-meet" ] || cp -p "$CONF" "$CONF.before-ea-meet"
# The secret goes through a file only root can read, never on a command line.
NEW="$(mktemp "$CONF.XXXXXX")"
while IFS= read -r line; do
  line="${line//SERVER-IP/$IP}"; line="${line//SERVER-ADDRESS/$ADDRESS}"; printf '%s\n' "${line//RELAY-SECRET/$SECRET}"
done < "$APP/server/deploy/turnserver.conf.example" > "$NEW"
chown root:turnserver "$NEW"
chmod 640 "$NEW"
mv "$NEW" "$CONF"
ports allow
systemctl enable coturn >/dev/null 2>&1 || true
systemctl restart coturn || true

echo "== Testing it"
URLS="turn:$ADDRESS:3478?transport=udp,turn:$ADDRESS:3478?transport=tcp"
cd "$APP/server"
works=""
for _ in 1 2 3 4 5; do
  # In the environment these win over the settings file, so nothing is saved yet.
  if TURN_URLS="$URLS" TURN_SECRET="$SECRET" runuser -u eameet -- "$(command -v node)" --env-file="$ENV" cli.mjs test-relay; then works=1; break; fi
  sleep "${EA_MEET_WAIT:-2}"
done
if [ -z "$works" ]; then
  echo "The relay did not pass the test, so EA Meet's settings were NOT changed. The reason may be in:"
  echo "  journalctl -u coturn -n 20 --no-pager"
  exit 1
fi

printf 'TURN_URLS=%s\nTURN_SECRET=%s\n' "$URLS" "$SECRET" | save_env
systemctl restart ea-meet
echo "Done: calls now have their own relay, and EA Meet restarted."
echo "If you use a Vultr firewall group, also open there: 3478 TCP, 3478 UDP and 49160-49999 UDP."
echo "Then try a call between a computer on Wi-Fi and a phone on mobile data."
