#!/usr/bin/env bash
# Makes the www address work too: www.meet.example.com sends people on to meet.example.com.
#
#   bash /opt/ea-meet/server/deploy/setup-www.sh
#
# The www address must already point at this server. The HTTPS certificate is free and comes,
# and is renewed, by itself. Safe to run again. EA Meet keeps running.
set -Eeuo pipefail
APP="${EA_MEET_APP:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)}"
ENV="${EA_MEET_ETC:-/etc/ea-meet}/env"
. "$APP/server/deploy/sites.sh"
[ -f "$ENV" ] || { echo "$ENV is missing. Install EA Meet first (docs/SERVER-SETUP.md)."; exit 1; }

MAIN="$(setting "$ENV" PUBLIC_URL | sed 's:https*\://::; s:/.*::')"
ADDRESS="www.$MAIN"
check_address "$ADDRESS" "$ADDRESS"

echo "== Web address and HTTPS"
add_site www <<SITE
$ADDRESS {
	redir https://$MAIN{uri} permanent
}
SITE
wait_for "https://$ADDRESS/"
echo "Done: https://$ADDRESS now leads to https://$MAIN"
