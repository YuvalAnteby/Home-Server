#!/usr/bin/env bash
# Simulates outages minute by minute with a fake clock; touches no real network.
set -euo pipefail
script=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/wifi-watchdog.sh
[[ -f "$script" ]] || { echo 'Missing watchdog script' >&2; exit 1; }
export T=$(mktemp -d)
trap 'rm -rf -- "$T"' EXIT
export STATE_DIR="$T/state" UPTIME_FILE="$T/uptime"

curl() { cat "$T/http_code"; }
nmcli() {
    if [[ "$*" == *'device connect'* ]]; then echo "$MINUTE wifi" >> "$T/actions"; else echo 'wlan0:wifi'; fi
}
systemctl() { echo "$MINUTE $*" >> "$T/actions"; }
sleep() { :; }
export -f curl nmcli systemctl sleep

at() { # minute, http code
    export MINUTE=$1
    echo "$((1000 + $1 * 60)).00 0.00" > "$T/uptime"
    printf '%s' "$2" > "$T/http_code"
    bash "$script" >> "$T/output.log"
}
expect() { diff <(printf '%s' "$1") "$T/actions" || { echo "FAIL: $2" >&2; exit 1; }; }

: > "$T/actions"
for m in $(seq 0 60); do at "$m" 000; done
expect '3 wifi
10 wifi
15 restart NetworkManager
20 wifi
20 restart NetworkManager
30 wifi
30 restart NetworkManager
40 wifi
40 restart NetworkManager
50 wifi
50 restart NetworkManager
60 reboot
' 'one-hour outage timeline'

# Coming back online resets the clock.
rm -rf "$STATE_DIR"; : > "$T/actions"
for m in 0 1 2 3 4; do at "$m" 000; done
at 5 204
for m in 6 7 8; do at "$m" 000; done
expect '3 wifi
' 'recovery should reset the timer'
at 9 000
expect '3 wifi
9 wifi
' 'second outage starts counting from zero'

# A captive or error page is not "online".
rm -rf "$STATE_DIR"; : > "$T/actions"
for m in 0 1 2 3; do at "$m" 200; done
expect '3 wifi
' 'only a 204 counts as online'

# Online: do nothing.
rm -rf "$STATE_DIR"; : > "$T/actions"
for m in 0 10 60 120; do at "$m" 204; done
expect '' 'no action while online'
echo 'Watchdog checks passed.'
