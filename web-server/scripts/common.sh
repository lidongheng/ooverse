#!/usr/bin/env bash
set -Eeuo pipefail

fail() { printf '%s\n' "$*" >&2; exit 1; }

init_environment() {
  [[ "$EUID" -ne 0 ]] || fail 'Run deployments as the dedicated non-root service user';
  [[ "$DEPLOY_ROOT" = /* && "$DEPLOY_ROOT" != / && "$DEPLOY_ROOT" != *$'\n'* ]] || fail 'Invalid deploy root';
  [[ -d "$DEPLOY_ROOT/releases" && ! -L "$DEPLOY_ROOT/releases" ]] || fail 'Initialize deploy root first';
  DEPLOY_ROOT=$(realpath -e "$DEPLOY_ROOT");
  [[ "$NODE_BIN" = /* && -x "$NODE_BIN" ]] || fail 'An absolute Node 18 executable is required';
  NODE_BIN=$(realpath -e "$NODE_BIN");
  [[ "$("$NODE_BIN" -p 'process.versions.node.split(".")[0]')" = 18 ]] || fail 'Production requires Node 18';
  export PATH="$(dirname "$NODE_BIN"):$PATH";
  export WEB_SERVER_NODE="$NODE_BIN";
  export WEB_SERVER_LOG_DIRECTORY="$DEPLOY_ROOT/logs";
  export PM2_HOME="$DEPLOY_ROOT/pm2";
  export PM2_CLI="$DEPLOY_ROOT/supervisor/node_modules/pm2/bin/pm2";
  export TZ=UTC;
  export NODE_ENV=production;
  mkdir -p "$WEB_SERVER_LOG_DIRECTORY" "$PM2_HOME";
  # 同一部署根目录只允许一个发布或回滚任务。
  exec 9>"$DEPLOY_ROOT/.deploy.lock";
  flock -n 9 || fail 'Another deployment is running';
}

release_path() {
  [[ "$1" =~ ^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$ ]] || fail 'Invalid release ID';
  printf '%s/releases/%s\n' "$DEPLOY_ROOT" "$1";
}

validate_release() {
  WEB_SERVER_ASSET_ROOT="$1/assets" "$NODE_BIN" "$1/src/server.js" --config "$1/config/production.js" --check;
}

switch_current() {
  if [[ -L "$DEPLOY_ROOT/.current-next" ]]; then
    rm -- "$DEPLOY_ROOT/.current-next";
  fi
  ln -s "$1" "$DEPLOY_ROOT/.current-next";
  mv -Tf "$DEPLOY_ROOT/.current-next" "$DEPLOY_ROOT/current";
}

start_release() {
  export WEB_SERVER_RELEASE="$1";
  "$NODE_BIN" "$PM2_CLI" startOrRestart "$1/ecosystem.config.cjs" --only ooverse-web-server --update-env;
}

verify_release() {
  local expected="$1";
  local attempt;
  for attempt in {1..20}; do
    if curl --fail --silent --max-time 2 http://127.0.0.1:8165/readyz >/dev/null; then
      if "$NODE_BIN" "$PM2_CLI" jlist | "$NODE_BIN" -e '
        let input = "";
        process.stdin.on("data", (chunk) => { input += chunk; });
        process.stdin.on("end", () => {
          const app = JSON.parse(input).find((item) => item.name === "ooverse-web-server");
          process.exit(app && app.pm2_env.status === "online" && app.pm2_env.pm_cwd === process.argv[1] ? 0 : 1);
        });
      ' "$expected"; then
        return 0;
      fi
    fi
    sleep 1;
  done
  return 1;
}

save_processes() {
  "$NODE_BIN" "$PM2_CLI" save --force;
}
