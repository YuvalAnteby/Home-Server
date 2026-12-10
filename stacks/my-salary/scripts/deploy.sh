#!/usr/bin/env bash
set -euo pipefail

deploy_host=${1:-${DEPLOY_HOST:-}}
if [[ ! "$deploy_host" =~ ^[[:alnum:]_][[:alnum:]_.@-]*$ ]]; then
    echo 'Set DEPLOY_HOST to user@tailscale-hostname.' >&2
    exit 1
fi
image=${APP_IMAGE:-}
if [[ ! "$image" =~ ^ghcr\.io/yuvalanteby/my-salary@sha256:[0-9a-f]{64}$ ]]; then
    echo 'Set APP_IMAGE to the published ghcr.io/yuvalanteby/my-salary@sha256:... digest.' >&2
    exit 1
fi
repo_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
compose_file=$(mktemp)
trap 'rm -f -- "$compose_file"' EXIT
ssh_options=(-o BatchMode=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=15)

ssh "${ssh_options[@]}" "$deploy_host" '
set -eu
mkdir -p ~/apps/my-salary
cd ~/apps/my-salary
if ! test -s .env; then
    echo "Create ~/apps/my-salary/.env with APP_PASSWORD first." >&2
    exit 1
fi
docker compose version
docker info >/dev/null
'

sed "s|ghcr.io/yuvalanteby/my-salary:main|$image|" "$repo_dir/docker-compose.production.yml" > "$compose_file"
scp "${ssh_options[@]}" "$compose_file" "${deploy_host}:apps/my-salary/.deploy-compose.yml"
ssh "${ssh_options[@]}" "$deploy_host" '
set -eu
cd ~/apps/my-salary
docker compose -f .deploy-compose.yml pull my_salary
# A fresh bind mount is root-owned, but the app runs as node.
docker compose -f .deploy-compose.yml run --rm --no-deps --user root my_salary chown node:node /data </dev/null
mv -- .deploy-compose.yml docker-compose.yml
docker compose up -d --no-build --wait --wait-timeout 60 my_salary
docker compose ps
' </dev/null
echo 'Deployed to ~/apps/my-salary on Mint.'
