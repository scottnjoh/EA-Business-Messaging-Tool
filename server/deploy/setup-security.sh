#!/usr/bin/env bash
# Makes the machine itself safer (docs/SECURITY.md):
#
#   bash /opt/ea-meet/server/deploy/setup-security.sh
#
# - installs security updates by itself, every day (it never restarts the machine by itself);
# - blocks an address for 10 minutes after 5 wrong sign-ins to the server (fail2ban);
# - tells browsers not to show EA Meet inside another website, and which of a device's features it may use;
# - checks how one signs in to the server, and says what to do. It changes nothing about that.
#
# Free, safe to run again, and EA Meet keeps running.
set -Eeuo pipefail
APP="${EA_MEET_APP:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)}"
ETC="${EA_MEET_MACHINE:-/etc}"
. "$APP/server/deploy/sites.sh"

echo "== Security updates every day, and blocking of password guessing"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq unattended-upgrades fail2ban >/dev/null
cat > "$ETC/apt/apt.conf.d/20auto-upgrades" <<'CONF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
CONF
cat > "$ETC/fail2ban/jail.d/ea-meet.conf" <<'CONF'
[sshd]
enabled = true
backend = systemd
maxretry = 5
findtime = 10m
bantime = 10m
CONF
systemctl enable --now unattended-upgrades fail2ban >/dev/null 2>&1 || true
systemctl restart fail2ban || echo "(fail2ban did not start: journalctl -u fail2ban -n 20 --no-pager)"

echo "== What browsers may do with EA Meet's pages"
OLD="$(mktemp -d)"; trap 'rm -rf "$OLD"' EXIT
CHANGED=0
for f in "$CADDY/Caddyfile" "$CADDY"/ea-meet.d/*.caddy; do
  [ -f "$f" ] || continue
  if ! grep -q 'Referrer-Policy' "$f" || grep -q 'frame-ancestors' "$f"; then continue; fi
  cp -p "$f" "$OLD/$(basename "$f")"
  sed -i -E 's/^([[:space:]]*)Referrer-Policy .*/&\n\1Content-Security-Policy "frame-ancestors '"'none'"'"\n\1Permissions-Policy "camera=(self), microphone=(self), display-capture=(self), geolocation=(), payment=(), usb=()"/' "$f"
  CHANGED=1
done
if [ "$CHANGED" = 1 ]; then
  if ! caddy validate --config "$CADDY/Caddyfile" >/dev/null 2>&1; then
    for f in "$OLD"/*; do
      if [ "$(basename "$f")" = Caddyfile ]; then cp -p "$f" "$CADDY/Caddyfile"; else cp -p "$f" "$CADDY/ea-meet.d/"; fi
    done
    echo "The web server did not accept this, so its settings stay as they were."; exit 1
  fi
  systemctl reload caddy
else
  echo "Already done."
fi

echo "== Signing in to this server"
if sshd -T 2>/dev/null | grep -qi '^passwordauthentication no'; then
  echo "Good: only with a key, not with a password."
else
  echo "TO DO: this server can be entered with a password. A key is much safer (docs/SECURITY.md)."
fi
echo "Done: security updates, blocking and page protection are on."
