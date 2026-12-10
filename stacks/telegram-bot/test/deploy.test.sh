#!/usr/bin/env bash
set -euo pipefail
deploy_script=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)/scripts/deploy.sh
[[ -f "$deploy_script" ]] || { echo 'Missing deployment script' >&2; exit 1; }
export T=$(mktemp -d)
trap 'rm -rf -- "$T"' EXIT

# A stand-in binary: prints what the real bot prints when it has no token.
fake_binary() { printf '#!/bin/sh\n# %s\necho "Error: TELEGRAM_BOT_TOKEN is not set in the environment variables."\nexit 1\n' "$1"; }

# Replace network and systemd boundaries; execute the real remote commands.
ssh() { local cmd="${*: -1}"; bash -c "${cmd//\/opt\/telegram_bot/$T/app}"; }
scp() { local dest="${*: -1}"; cp -- "${@: -2:1}" "$T/app/${dest##*/}"; }
systemctl() { cat "$T/pid"; }
# systemd restarts the killed bot, unless the installed version crashes on startup.
kill() {
    printf 'kill %s\n' "$1" >> "$T/kills"
    if grep -q crashes "$T/app/main"; then echo 0 > "$T/pid"; else echo $(($1 + 1)) > "$T/pid"; fi
}
sleep() { :; }
export -f ssh scp systemctl kill sleep

reset() {
    rm -rf "$T/app"; mkdir -p "$T/app"; : > "$T/kills"; echo 100 > "$T/pid"
    fake_binary old > "$T/app/main"; chmod 755 "$T/app/main"
    echo 'TELEGRAM_BOT_TOKEN=sentinel' > "$T/app/.env"
}
deploy() { BOT_BINARY="$T/build" bash "$deploy_script" "${1:-user@server}" > "$T/output.log" 2>&1; }
fail() { echo "FAIL: $1" >&2; cat "$T/output.log" >&2; exit 1; }

reset; fake_binary new > "$T/build"
deploy || fail 'good build should deploy'
grep -q '# new' "$T/app/main" || fail 'new binary not installed'
grep -q '# old' "$T/app/main.old" || fail 'previous binary not kept'
grep -q 'kill 100' "$T/kills" || fail 'bot not restarted'
[[ $(cat "$T/app/.env") == 'TELEGRAM_BOT_TOKEN=sentinel' ]] || fail '.env changed'

reset; printf '#!/bin/sh\necho "cannot load library"\nexit 1\n' > "$T/build"
if deploy; then fail 'broken binary accepted'; fi
grep -q '# old' "$T/app/main" || fail 'broken binary replaced the running one'
[[ ! -s "$T/kills" ]] || fail 'bot restarted for a broken binary'

reset; fake_binary crashes > "$T/build"
if deploy; then fail 'crashing version reported as success'; fi
grep -q '# old' "$T/app/main" || fail 'previous version not restored'

reset; fake_binary new > "$T/build"; rm "$T/app/.env"
if deploy; then fail 'deployed without .env'; fi
grep -q '# old' "$T/app/main" || fail 'binary changed without .env'

reset
if deploy 'host; touch injected'; then fail 'unsafe host accepted'; fi
echo 'Deployment checks passed.'
