#!/usr/bin/env bash
# 26.12.15.6 07:26PM
# Build, test and deploy Funeral Quest to a server over SSH, then (re)start it under PM2.
#
# Target settings come from TOOLS/deploy.env (gitignored), for example:
#   DEPLOY_SSH=user@host   DEPLOY_PORT=22   DEPLOY_KEY=~/.ssh/id_ed25519
#   DEPLOY_KNOWN_HOSTS=~/.ssh/known_hosts   DEPLOY_PATH=/srv/funeral-quest
#   DEPLOY_NODE_BIN=/home/user/.nvm/versions/node/v24.x.y/bin
# The server needs a .env in DEPLOY_PATH (see SRC/config/.env.example); this script never
# creates or overwrites it.
set -euo pipefail
cd "$(dirname "$0")/.."

ENV_FILE="TOOLS/deploy.env"
[ -f "$ENV_FILE" ] || { echo "Missing $ENV_FILE (see header of this script)"; exit 1; }
# shellcheck disable=SC1090
source "$ENV_FILE"
: "${DEPLOY_SSH:?}" "${DEPLOY_PORT:?}" "${DEPLOY_KEY:?}" "${DEPLOY_KNOWN_HOSTS:?}" "${DEPLOY_PATH:?}" "${DEPLOY_NODE_BIN:?}"

SSH=(ssh -i "$DEPLOY_KEY" -p "$DEPLOY_PORT" -o IdentitiesOnly=yes -o PasswordAuthentication=no
     -o StrictHostKeyChecking=yes -o UserKnownHostsFile="$DEPLOY_KNOWN_HOSTS" "$DEPLOY_SSH")
SCP=(scp -i "$DEPLOY_KEY" -P "$DEPLOY_PORT" -o IdentitiesOnly=yes -o PasswordAuthentication=no
     -o StrictHostKeyChecking=yes -o UserKnownHostsFile="$DEPLOY_KNOWN_HOSTS")

echo "==> Type-check, test, build"
npm run --silent typecheck
npx vitest run --reporter=dot
rm -rf BUILD/out && npm run --silent build

echo "==> Package"
STAGE="BUILD/tmp/deploy"
rm -rf "$STAGE" && mkdir -p "$STAGE/seed-data"
cp -r package.json package-lock.json ecosystem.config.cjs BUILD/out "$STAGE/" 2>/dev/null
mkdir -p "$STAGE/BUILD" && mv "$STAGE/out" "$STAGE/BUILD/out"
SRC_TABLES="REFERENCE/FuneralQuest/dist"
for f in events.txt news_blurbs.txt no_customers.txt yangs.txt yangs_nice.txt risks.txt soft_sell.txt hard_sell.txt ratings.txt karma.txt swear_words.txt; do
  cp "$SRC_TABLES/$f" "$STAGE/seed-data/"
done
tar -C "$STAGE" -czf BUILD/tmp/deploy.tgz .
BUILD_ID=$(node -e "import('./BUILD/out/server/build-info.js').then(m=>console.log(m.BUILD_INFO.version+' build '+m.BUILD_INFO.build))")
echo "    $BUILD_ID"

echo "==> Upload"
"${SCP[@]}" BUILD/tmp/deploy.tgz "$DEPLOY_SSH:/tmp/funeral-quest-deploy.tgz"

echo "==> Install and restart on the server"
"${SSH[@]}" bash -s -- "$DEPLOY_PATH" "$DEPLOY_NODE_BIN" <<'REMOTE'
set -euo pipefail
APP="$1"; export PATH="$2:$PATH"
cd "$APP"
[ -f .env ] || { echo "No .env in $APP - create it first (SRC/config/.env.example)"; exit 1; }
rm -rf BUILD/out seed-data
tar -xzf /tmp/funeral-quest-deploy.tgz -C "$APP"
rm -f /tmp/funeral-quest-deploy.tgz
npm ci --omit=dev --no-audit --no-fund --loglevel=error
npm run --silent db:migrate
npm run --silent db:seed -- --source seed-data
command -v pm2 >/dev/null || npm install -g pm2 --no-audit --no-fund --loglevel=error
pm2 startOrReload ecosystem.config.cjs --update-env
pm2 save
# Boot persistence without root: a crontab @reboot entry that resurrects the saved PM2 list.
CRON="@reboot PATH=$2:/usr/bin:/bin pm2 resurrect >/dev/null 2>&1"
# (crontab -l fails when no crontab exists yet, and grep -v fails on empty input; neither is an error here)
{ { crontab -l 2>/dev/null || true; } | { grep -vF 'pm2 resurrect' || true; }; echo "$CRON"; } | crontab -
crontab -l | grep -F 'pm2 resurrect' >/dev/null || { echo "Failed to install the @reboot entry"; exit 1; }
sleep 2
pm2 ls
REMOTE

echo "==> Done: $BUILD_ID"
