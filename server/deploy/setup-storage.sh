#!/usr/bin/env bash
# Connects Wasabi, so that shared files and the nightly backups are kept outside this server and
# paying clients have unlimited storage (docs/FILES.md):
#
#   bash /opt/ea-meet/server/deploy/setup-storage.sh
#
# Asks for a name, the region and an access key. EA Meet then makes the buckets itself: one for
# the backups, and one for each company when it shares its first file. Nothing is saved, and
# EA Meet keeps running as it is, until making and using the first bucket has worked.
set -Eeuo pipefail

ETC="${EA_MEET_ETC:-/etc/ea-meet}"
APP="${EA_MEET_APP:-/opt/ea-meet}"
ENV="$ETC/env"
. "$APP/server/deploy/sites.sh"
[ -f "$ENV" ] || { echo "$ENV is missing. Install EA Meet first (docs/SERVER-SETUP.md)."; exit 1; }
umask 077

ask() { # ask "What" CURRENT  -> ANSWER
  local now=""; [ -z "$2" ] || now=" [$2]"
  printf '%s%s: ' "$1" "$now"
  IFS= read -r ANSWER || true
  ANSWER="${ANSWER//[[:space:]]/}"
  ANSWER="${ANSWER:-$2}"
}
stop() { echo "$1 Nothing was changed."; exit 1; }

BEFORE="$(setting "$ENV" WASABI_NAME)"
echo "All buckets start with the same name. It must be the one in the key's policy at Wasabi (docs/FILES.md)."
ask "Name for the buckets, without the last hyphen" "${BEFORE:-ea-meet-cm}"; NAME="$ANSWER"
echo "$NAME" | grep -Eq '^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$' || stop "Use 3 to 30 small letters, digits and hyphens."
if [ -n "$BEFORE" ] && [ "$BEFORE" != "$NAME" ]; then
  echo "EA Meet already keeps files in buckets that start with \"$BEFORE\". Files that are only there would no longer open."
  stop "Stopped."
fi
REGION_BEFORE="$(setting "$ENV" WASABI_REGION)"
ask "Region" "${REGION_BEFORE:-eu-central-1}"; REGION="$ANSWER"
echo "$REGION" | grep -Eq '^[a-z]{2}-[a-z]+-[0-9]+$' || stop "That is not a region. It looks like eu-central-1."
ask "Access key" ""; KEY="$ANSWER"
case "$KEY" in ""|*[!A-Za-z0-9]*) stop "That doesn't look like an access key.";; esac
echo "Paste the secret key and press Enter (nothing shows as you paste):"
IFS= read -rs SECRET || true
SECRET="${SECRET//[[:space:]]/}"
case "$SECRET" in ""|*[!A-Za-z0-9/+=]*) stop "That doesn't look like a secret key.";; esac

echo "Making the first bucket and trying it..."
cd "$APP/server"
as_app() { runuser -u eameet -- "$(command -v node)" --env-file="$ENV" cli.mjs "$@"; }
# In the environment these win over the settings file, and no other program can read them there.
export WASABI_NAME="$NAME" WASABI_REGION="$REGION" WASABI_KEY_ID="$KEY" WASABI_SECRET="$SECRET"
as_app test-storage || stop "Wasabi did not pass the test."

printf 'WASABI_NAME=%s\nWASABI_REGION=%s\nWASABI_KEY_ID=%s\nWASABI_SECRET=%s\n' "$NAME" "$REGION" "$KEY" "$SECRET" \
  | save_settings "$ENV" WASABI_NAME WASABI_REGION WASABI_KEY_ID WASABI_SECRET
systemctl restart ea-meet
echo "Saved, and EA Meet restarted. Copying the files that are already shared..."
as_app storage-sync || echo "Some files were not copied yet. EA Meet tries again every minute."
echo "Making the first backup at Wasabi..."
"$APP/server/deploy/backup.sh" || { echo "Storage works, but the backup did not. Send the lines above to whoever helps you."; exit 1; }
echo "Done: every company's files go to a bucket of its own at Wasabi, backups to \"$NAME-backups\", and paying clients have unlimited storage."
