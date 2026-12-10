#!/usr/bin/env bash
# Run every minute by wifi-watchdog.timer. Escalates while the internet stays unreachable.
#
#   minutes offline   action
#   3, 10             reconnect Wi-Fi
#   15                restart NetworkManager
#   20, 30, 40, 50    reconnect Wi-Fi, then restart NetworkManager if still offline
#   60                reboot
set -uo pipefail

state=${STATE_DIR:-/run/wifi-watchdog}   # in /run, so a reboot starts the clock again
now=$(cut -d. -f1 "${UPTIME_FILE:-/proc/uptime}")   # unaffected by clock changes

# Both addresses answer 204. Anything else, including a login page, counts as offline.
online() {
    local url
    for url in http://connectivity-check.ubuntu.com/ http://cp.cloudflare.com/generate_204; do
        [[ $(curl -s -o /dev/null -m 10 -w '%{http_code}' "$url") == 204 ]] && return 0
    done
    return 1
}

reconnect_wifi() {
    local device
    device=$(nmcli -t -f DEVICE,TYPE device | awk -F: '$2 == "wifi" { print $1; exit }')
    echo "Reconnecting Wi-Fi ($device)"
    nmcli --wait 60 device connect "$device" || echo "Wi-Fi reconnect failed"
}

restart_network() {
    echo "Restarting NetworkManager"
    systemctl restart NetworkManager
}

mkdir -p "$state"

if online; then
    if [[ -f "$state/since" ]]; then
        echo "Back online after $(( (now - $(cat "$state/since")) / 60 )) minutes"
        rm -f "$state/since" "$state/step"
    fi
    exit 0
fi

[[ -f "$state/since" ]] || echo "$now" > "$state/since"
minutes=$(( (now - $(cat "$state/since")) / 60 ))
last=$(cat "$state/step" 2>/dev/null || echo 0)

due=0
for step in 3 10 15 20 30 40 50 60; do
    (( minutes >= step )) && due=$step
done
(( due > last )) || exit 0
echo "$due" > "$state/step"
echo "Offline for $minutes minutes"

case $due in
    3 | 10) reconnect_wifi ;;
    15) restart_network ;;
    60) echo "Rebooting"; systemctl reboot ;;
    *) reconnect_wifi; sleep 30; online || restart_network ;;
esac
