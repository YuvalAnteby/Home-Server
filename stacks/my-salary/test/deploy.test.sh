#!/usr/bin/env bash
set -euo pipefail
deploy_script=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)/scripts/deploy.sh
[[ -f "$deploy_script" ]] || { echo 'Missing Bash deployment script' >&2; exit 1; }
test_dir=$(mktemp -d)
trap 'rm -rf -- "$test_dir"' EXIT
export SALARY_TEST_DIR="$test_dir" FAIL_AT=''
export APP_IMAGE="ghcr.io/yuvalanteby/my-salary@sha256:$(printf 'a%.0s' {1..64})"
app_dir="$test_dir/app"
mkdir -p "$app_dir/data" "$app_dir/public"
printf 'APP_PASSWORD=sentinel\n' > "$app_dir/.env"
printf 'database-sentinel' > "$app_dir/data/app.db"
printf 'obsolete' > "$app_dir/public/obsolete.js"

# Replace network and Docker boundaries; execute the real remote commands.
ssh() {
    printf 'ssh\n' >> "$SALARY_TEST_DIR/transport.log"
    local remote_command="${*: -1}"
    if [[ "$remote_command" == *'docker compose -f .deploy-compose.yml pull'* ]]; then
        [[ "$FAIL_AT" != remote ]] || return 17
    else
        [[ "$FAIL_AT" != ssh ]] || return 17
    fi
    remote_command=${remote_command//\~\/apps\/my-salary/$SALARY_TEST_DIR/app}
    bash -c "$remote_command"
}
scp() {
    printf 'scp\n' >> "$SALARY_TEST_DIR/transport.log"
    [[ "$FAIL_AT" != scp ]] || return 17
    cp -- "${@: -2:1}" "$SALARY_TEST_DIR/app/.deploy-compose.yml"
}
docker() {
    printf '%s\n' "$*" >> "$SALARY_TEST_DIR/docker.log"
    if [[ "$FAIL_AT" == pull && "$*" == 'compose -f .deploy-compose.yml pull my_salary' ]]; then return 17; fi
    if [[ "$FAIL_AT" == startup && "$*" == 'compose up '* ]]; then return 17; fi
    # Compose run reads stdin by default, including any remaining remote script.
    if [[ "$*" == 'compose -f .deploy-compose.yml run '* ]]; then cat > /dev/null; fi
}
export -f ssh scp docker

bash "$deploy_script" 'youruser@mint.example.ts.net' > "$test_dir/output.log" 2>&1 || { cat "$test_dir/output.log"; exit 1; }
grep -Fq "image: $APP_IMAGE" "$app_dir/docker-compose.yml"
! grep -q 'build:' "$app_dir/docker-compose.yml"
! grep -q '^compose build' "$test_dir/docker.log"
[[ $(cat "$app_dir/.env") == 'APP_PASSWORD=sentinel' ]]
[[ $(cat "$app_dir/data/app.db") == 'database-sentinel' ]]
[[ $(cat "$app_dir/public/obsolete.js") == obsolete ]]
grep -q '^compose up ' "$test_dir/docker.log" || { echo 'Startup was skipped after compose run consumed script stdin' >&2; exit 1; }

cp -- "$app_dir/docker-compose.yml" "$test_dir/previous-compose.yml"
for FAIL_AT in invalid invalid-image ssh scp remote pull startup; do
    export FAIL_AT
    : > "$test_dir/transport.log"
    : > "$test_dir/docker.log"
    target='mint-server'
    export APP_IMAGE="ghcr.io/yuvalanteby/my-salary@sha256:$(printf 'b%.0s' {1..64})"
    [[ "$FAIL_AT" != invalid ]] || target='host; touch /tmp/injected'
    [[ "$FAIL_AT" != invalid-image ]] || export APP_IMAGE='image; touch /tmp/injected'
    if bash "$deploy_script" "$target" > "$test_dir/output.log" 2>&1; then
        echo "Deployment ignored failure: $FAIL_AT" >&2; exit 1
    fi
    case "$FAIL_AT" in
        invalid|invalid-image) [[ ! -s "$test_dir/transport.log" ]] ;;
        ssh) ! grep -q scp "$test_dir/transport.log" ;;
        scp|remote|pull) ! grep -q '^compose up ' "$test_dir/docker.log" ;;
        startup) ! grep -q '^compose ps$' "$test_dir/docker.log" ;;
    esac
    if [[ "$FAIL_AT" != startup ]]; then cmp "$app_dir/docker-compose.yml" "$test_dir/previous-compose.yml"; fi
done
export FAIL_AT=''
rm -- "$app_dir/.env"
if bash "$deploy_script" mint-server > "$test_dir/output.log" 2>&1; then
    echo 'Deployment proceeded without the server password file' >&2; exit 1
fi
grep -Fq "Create $app_dir/.env" "$test_dir/output.log"
echo 'Deployment checks passed: pinned image, pull-only server, data preservation and failures.'
