# Shared by setup-console.sh and setup-instance.sh (not run by itself): reading and changing
# the settings, and giving a website on this server its own address with HTTPS.

CADDY="${EA_MEET_CADDY:-/etc/caddy}"

[ "$(id -u)" = 0 ] || { echo "Run this as root."; exit 1; }

setting() { grep -E "^$2=" "$1" | tail -1 | cut -d= -f2- || true; }   # setting FILE NAME

# save_settings FILE NAME...  replaces those names with the lines on standard input. Same owner
# and permissions, and the old file is only replaced by a complete new one.
save_settings() {
  local file="$1" new; shift
  new="$(mktemp "$file.XXXXXX")"
  chown --reference="$file" "$new"; chmod --reference="$file" "$new"
  grep -vE "^($(IFS='|'; echo "$*"))=" "$file" > "$new" || true
  cat >> "$new"
  mv "$new" "$file"
}

# Stops with instructions when the address is no address, is in use, or points somewhere else.
check_address() {
  local a="$1" here there
  echo "$a" | grep -Eq '^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$' \
    || { echo "Give the web address in small letters, without https://  Example: $2"; exit 1; }
  # Only a real site line counts: older files hold a commented-out example of the console's.
  if grep -qE "^[[:space:]]*${a//./\\.}[[:space:]]*\{" "$CADDY/Caddyfile" 2>/dev/null; then echo "$a is already the address of EA Meet itself. Use another one, for example $2"; exit 1; fi
  here="$(ip -4 route get 1.1.1.1 2>/dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p' || true)"
  there="$(getent ahostsv4 "$a" | awk 'NR==1{print $1}' || true)"
  if [ -n "$here" ] && [ "$here" != "$there" ]; then
    echo "$a does not point at this server yet (it shows \"${there:-nothing}\")."
    echo "In Cloudflare, open the domain, then DNS, then Add record: type A, name ${a%.*.*}, IPv4 address $here, proxy status \"DNS only\"."
    echo "Then run this command again. Nothing was changed."
    exit 1
  fi
}

# add_site NAME  puts the site on standard input in a file of its own and loads it. Caddy
# keeps running with what it had if it does not accept the new file.
add_site() {
  local file="$CADDY/ea-meet.d/$1.caddy" before=""
  mkdir -p "$CADDY/ea-meet.d"
  if ! grep -qF "import /etc/caddy/ea-meet.d/*.caddy" "$CADDY/Caddyfile"; then
    printf '\n# The console and the test copies, each in a file of its own.\nimport /etc/caddy/ea-meet.d/*.caddy\n' >> "$CADDY/Caddyfile"
  fi
  if [ -f "$file" ]; then before="$(cat "$file")"; fi
  cat > "$file"
  if ! caddy validate --config "$CADDY/Caddyfile" >/dev/null 2>&1; then
    caddy validate --config "$CADDY/Caddyfile" 2>&1 | tail -3 || true
    if [ -n "$before" ]; then printf '%s\n' "$before" > "$file"; else rm -f "$file"; fi
    echo "The web server did not accept this, so the web addresses stay as they were."; exit 1
  fi
  systemctl reload caddy
}

# update_now SCRIPT BRANCH  rebuilds, waiting its turn when another update is running.
update_now() {
  local code
  while :; do
    code=0
    FORCE=1 bash "$1" "$2" || code=$?
    [ "$code" = 4 ] || return "$code"
    echo "(waiting for it to finish)"; sleep "${EA_MEET_RETRY:-20}"
  done
}

# Waits for the HTTPS certificate (usually under a minute).
wait_for() {
  for _ in $(seq 1 "${EA_MEET_WAIT:-30}"); do
    if curl -fsS --max-time 5 -o /dev/null "$1" 2>/dev/null; then return 0; fi
    sleep 2
  done
  echo "($1 does not answer yet. The certificate can take a few minutes: journalctl -u caddy -n 20 --no-pager)"
}
