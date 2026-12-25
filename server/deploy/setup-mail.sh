#!/usr/bin/env bash
# Sets up email (MailerSend) on the server, or replaces the token:
#
#   bash /opt/ea-meet/server/deploy/setup-mail.sh
#
# Asks for the MailerSend API token (not shown as you paste it) and an address to try it
# on. The token is saved, and EA Meet restarted, only after MailerSend accepted the test.
set -euo pipefail

ETC="${EA_MEET_ETC:-/etc/ea-meet}"
APP="${EA_MEET_APP:-/opt/ea-meet}"
ENV="$ETC/env"
[ "$(id -u)" = 0 ] || { echo "Run this as root."; exit 1; }
[ -f "$ENV" ] || { echo "$ENV is missing. Install EA Meet first (docs/SERVER-SETUP.md)."; exit 1; }

echo "Paste your MailerSend API token and press Enter (nothing shows as you paste):"
IFS= read -rs TOKEN || true
TOKEN="${TOKEN//[[:space:]]/}"
case "$TOKEN" in
  "") echo "No token was pasted. Nothing was changed."; exit 1;;
  *[!A-Za-z0-9._-]*) echo "That doesn't look like a MailerSend token. Nothing was changed."; exit 1;;
esac
echo "Send a test email to which address?"
IFS= read -r TO || true
[ -n "$TO" ] || { echo "No address was given. Nothing was changed."; exit 1; }

echo "Sending the test email..."
cd "$APP/server"
# Passed in the environment, never on a command line, where other programs could read it.
export MAILERSEND_API_TOKEN="$TOKEN" MAIL_MODE=mailersend
if ! runuser -u eameet -- "$(command -v node)" --env-file="$ENV" cli.mjs test-mail "$TO"; then
  echo "The token was NOT saved, and nothing was changed."
  exit 1
fi

# Same owner and permissions; the old settings are only replaced by a complete new file.
umask 077
NEW="$(mktemp "$ETC/env.XXXXXX")"
trap 'rm -f "$NEW"' EXIT
grep -vE '^(MAILERSEND_API_TOKEN|MAIL_MODE)=' "$ENV" > "$NEW" || true
printf 'MAILERSEND_API_TOKEN=%s\n' "$TOKEN" >> "$NEW"
chown --reference="$ENV" "$NEW"
chmod --reference="$ENV" "$NEW"
mv "$NEW" "$ENV"
systemctl restart ea-meet
echo "Done: email is set up and EA Meet restarted. Check that the test email arrived (look in spam too)."
