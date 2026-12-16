#!/usr/bin/env bash
# 26.12.15.6 07:26PM
# Installs the deploy public key on the deploy target (TOOLS/deploy.env), asking once for the
# server account's SSH password. Run it yourself:  bash TOOLS/install-deploy-key.sh
set -euo pipefail
cd "$(dirname "$0")/.."
source TOOLS/deploy.env
ssh-copy-id -i "${DEPLOY_KEY/#\~/$HOME}.pub" -p "$DEPLOY_PORT" \
  -o UserKnownHostsFile="${DEPLOY_KNOWN_HOSTS/#\~/$HOME}" -o PubkeyAuthentication=no "$DEPLOY_SSH"
