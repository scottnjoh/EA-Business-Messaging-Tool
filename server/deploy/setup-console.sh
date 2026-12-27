#!/usr/bin/env bash
# Puts the owner's console online at an address of its own (docs/CONSOLE.md):
#
#   bash /opt/ea-meet/server/deploy/setup-console.sh console.meet.example.com
#
# The address must already point at this server. Safe to run again, for example to add the
# GitHub key later, which is only needed to move versions between the environments.
set -Eeuo pipefail
APP="${EA_MEET_APP:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)}"
ENV="${EA_MEET_ETC:-/etc/ea-meet}/env"
. "$APP/server/deploy/sites.sh"
[ -f "$ENV" ] || { echo "$ENV is missing. Install EA Meet first (docs/SERVER-SETUP.md)."; exit 1; }

ADDRESS="${1:-}"
check_address "$ADDRESS" "console.$(setting "$ENV" PUBLIC_URL | sed 's:https*\://::; s:/.*::')"

TOKEN="$(setting "$ENV" GITHUB_TOKEN)"
if [ -z "$TOKEN" ] && [ -r /dev/tty ]; then
  echo "To move versions from the console, paste a GitHub key (docs/CONSOLE.md says how to make one)."
  echo "It is not shown. Press Enter alone to skip this: everything else in the console works without it."
  read -rs TOKEN < /dev/tty || true
  case "$TOKEN" in *[!A-Za-z0-9_]*) echo "That does not look like a GitHub key, so it was not saved."; TOKEN="";; esac
fi
{ echo "CONSOLE_URL=https://$ADDRESS"; if [ -n "$TOKEN" ]; then echo "GITHUB_TOKEN=$TOKEN"; fi; } | save_settings "$ENV" CONSOLE_URL GITHUB_TOKEN

echo "== Building the console (a few minutes)"
update_now "$APP/server/deploy/update.sh" "$(cat "$(dirname "$ENV")/branch" 2>/dev/null || echo main)"

echo "== Web address and HTTPS"
add_site console <<SITE
$ADDRESS {
	encode zstd gzip
	header {
		Strict-Transport-Security "max-age=31536000"
		X-Content-Type-Options "nosniff"
		X-Frame-Options "DENY"
		X-Robots-Tag "noindex, nofollow"
		Referrer-Policy "strict-origin-when-cross-origin"
		Content-Security-Policy "frame-ancestors 'none'"
		Permissions-Policy "camera=(self), microphone=(self), display-capture=(self), geolocation=(), payment=(), usb=()"
		-Server
	}
	root * $APP/web/dist-console
	@assets path /assets/*
	header @assets Cache-Control "public, max-age=31536000, immutable"
	@page path / /index.html
	header @page Cache-Control "no-cache"
	try_files {path} /index.html
	file_server
}
SITE
wait_for "https://$ADDRESS/"
echo "Done: the console is at https://$ADDRESS"
echo "Sign in with the email and password of your EA Meet owner account. Nobody else gets in."
