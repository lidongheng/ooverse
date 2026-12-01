#!/usr/bin/env bash
set -Eeuo pipefail
[[ $# = 1 && "$EUID" -ne 0 ]] || { echo 'Usage (service user): bootstrap.sh DEPLOY_ROOT' >&2; exit 1; };
[[ "$1" = /* && "$1" != / ]] || { echo 'Absolute deploy root required' >&2; exit 1; };
for command in curl git flock realpath; do command -v "$command" >/dev/null; done
export NVM_DIR="$HOME/.nvm";
if [[ ! -d "$NVM_DIR" ]]; then
  git clone --depth 1 --branch v0.40.3 https://github.com/nvm-sh/nvm.git "$NVM_DIR";
fi
[[ -f "$NVM_DIR/nvm.sh" ]] || { echo 'Invalid nvm installation' >&2; exit 1; };
source "$NVM_DIR/nvm.sh";
nvm install 18;
node_bin=$(nvm which 18);
mkdir -p "$1/releases" "$1/logs" "$1/pm2";
chmod 750 "$1" "$1/releases" "$1/logs" "$1/pm2";
printf 'Node interpreter for deployments: %s\n' "$node_bin";
printf 'After first successful deployment, install the systemd unit using install-systemd.sh as root.\n';
