#!/usr/bin/env bash
# 26.12.15.4 07:13PM
# Creates an admin account on the deploy target (TOOLS/deploy.env) over SSH.
#   bash TOOLS/admin-create-remote.sh <username> [owner|admin|moderator]
# The password is asked for with typing hidden, or read from the first line of standard input
# when piped. It is passed to the server over stdin, never as a command-line argument.
set -euo pipefail
cd "$(dirname "$0")/.."
source TOOLS/deploy.env
user="${1:?usage: admin-create-remote.sh <username> [role]}"
role="${2:-owner}"
[[ "$user" =~ ^[A-Za-z0-9_.-]{3,40}$ ]] || { echo "Usernames are 3-40 letters, numbers, . - or _" >&2; exit 2; }
[[ "$role" =~ ^(owner|admin|moderator)$ ]] || { echo "Role must be owner, admin or moderator" >&2; exit 2; }
if [ -t 0 ]; then
  read -rsp "Password for $user: " pw; echo
  read -rsp "Password again: " pw2; echo
  [ "$pw" = "$pw2" ] || { echo "The passwords do not match." >&2; exit 2; }
else
  IFS= read -r pw || true
  [ -n "$pw" ] || { echo "No password given. Run this in a real terminal, or pipe the password in on standard input." >&2; exit 2; }
fi
printf '%s\n' "$pw" | ssh -i "$DEPLOY_KEY" -p "$DEPLOY_PORT" -o IdentitiesOnly=yes -o PasswordAuthentication=no \
  -o UserKnownHostsFile="${DEPLOY_KNOWN_HOSTS:-$HOME/.ssh/known_hosts}" "$DEPLOY_SSH" \
  "export PATH=$DEPLOY_NODE_BIN:\$PATH; cd $DEPLOY_PATH && npm run --silent db:admin-create -- '$user' '$role'"
