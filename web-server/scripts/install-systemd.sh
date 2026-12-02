#!/usr/bin/env bash
set -Eeuo pipefail
[[ $# = 3 && "$EUID" = 0 ]] || { echo 'Usage (root): install-systemd.sh SERVICE_USER DEPLOY_ROOT NODE18_EXECUTABLE' >&2; exit 1; };
user="$1";
root="$2";
node_bin="$3";
[[ "$user" =~ ^[a-z_][a-z0-9_-]*$ && "$user" != root ]] || exit 1;
id "$user" >/dev/null;
[[ "$root" =~ ^/[a-zA-Z0-9/_.-]+$ && "$root" != / && "$node_bin" =~ ^/[a-zA-Z0-9/_.-]+$ ]] || exit 1;
root=$(realpath -e "$root");
node_bin=$(realpath -e "$node_bin");
[[ -f "$root/ooverse/web-server/package.json" && -f "$root/pm2/dump.pm2" && -x "$node_bin" ]] || { echo 'Deploy successfully before enabling boot recovery' >&2; exit 1; };
[[ "$("$node_bin" -p 'process.versions.node.split(".")[0]')" = 18 ]] || exit 1;
home_dir=$(getent passwd "$user" | cut -d: -f6);
cat > /etc/systemd/system/ooverse-web-server.service <<EOF
[Unit]
Description=Ooverse web-server PM2 supervisor
After=network.target

[Service]
Type=forking
User=$user
Environment=HOME=$home_dir
Environment=PM2_HOME=$root/pm2
Environment=PATH=$(dirname "$node_bin"):/usr/local/bin:/usr/bin:/bin
PIDFile=$root/pm2/pm2.pid
ExecStart=$node_bin $root/supervisor/node_modules/pm2/bin/pm2 resurrect
ExecStop=$node_bin $root/supervisor/node_modules/pm2/bin/pm2 kill
Restart=on-failure
TimeoutStartSec=60
TimeoutStopSec=30
UMask=0027
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload;
systemctl enable ooverse-web-server.service;
echo 'Unit enabled. During a maintenance window, stop the existing PM2 daemon as the service user and start this unit.';
