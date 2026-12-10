#!/usr/bin/env bash
# Installs a built bot binary on the server. No sudo: the service runs as the SSH user
# and has Restart=always, so stopping the process makes systemd start the new file.
set -euo pipefail

deploy_host=${1:-${DEPLOY_HOST:-}}
if [[ ! "$deploy_host" =~ ^[[:alnum:]_][[:alnum:]_.@-]*$ ]]; then
    echo 'Set DEPLOY_HOST to user@tailscale-hostname.' >&2
    exit 1
fi
binary=${BOT_BINARY:-dist-linux/main}
if [[ ! -f "$binary" ]]; then
    echo "No binary at $binary. Build it first." >&2
    exit 1
fi
ssh_options=(-o BatchMode=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=15)

ssh "${ssh_options[@]}" "$deploy_host" '
if ! test -s /opt/telegram_bot/.env; then
    echo "Create /opt/telegram_bot/.env first." >&2
    exit 1
fi
'
scp "${ssh_options[@]}" "$binary" "${deploy_host}:/opt/telegram_bot/main.new"
ssh "${ssh_options[@]}" "$deploy_host" '
set -eu
cd /opt/telegram_bot
chmod 755 main.new

# Run it from a folder without a .env: a working build stops at the missing token.
smoke=$(mktemp -d)
cp main.new "$smoke/main"
output=$(env -u TELEGRAM_BOT_TOKEN timeout 60 "$smoke/main" 2>&1 || true)
rm -rf -- "$smoke"
case $output in
    *"TELEGRAM_BOT_TOKEN is not set"*) ;;
    *) echo "New binary does not start: $output" >&2; rm -f main.new; exit 1 ;;
esac

# Succeeds if a new process appears and is still the same one 15 seconds later.
restart() {
    old=$(systemctl show -p MainPID --value telegram-bot)
    if [ "$old" != 0 ]; then kill "$old"; fi
    sleep 20
    new=$(systemctl show -p MainPID --value telegram-bot)
    sleep 15
    [ "$new" != 0 ] && [ "$new" != "$old" ] && [ "$new" = "$(systemctl show -p MainPID --value telegram-bot)" ]
}

cp -p main main.old
mv main.new main
if ! restart; then
    echo "New version did not stay up, restoring the previous one." >&2
    mv main.old main
    restart || echo "Previous version did not come back either." >&2
    exit 1
fi
echo "Bot restarted on the new version."
'
