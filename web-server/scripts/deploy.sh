#!/usr/bin/env bash
set -Eeuo pipefail
[[ $# = 4 ]] || { echo 'Usage: deploy.sh DEPLOY_ROOT RELEASE_ID PACKAGE_DIRECTORY NODE18_EXECUTABLE' >&2; exit 1; };
source "$(dirname "${BASH_SOURCE[0]}")/common.sh";
DEPLOY_ROOT="$1";
NODE_BIN="$4";
init_environment;
target=$(release_path "$2");
[[ "$3" = /* && -f "$3/package-lock.json" && -d "$3/assets" ]] || fail 'Invalid package directory';
# 守护进程使用稳定目录，发布版本清理不会删除正在运行的 PM2 模块。
if [[ ! -f "$PM2_CLI" ]]; then
  mkdir -p "$DEPLOY_ROOT/supervisor";
  cp "$3/package.json" "$3/package-lock.json" "$DEPLOY_ROOT/supervisor/";
  (cd "$DEPLOY_ROOT/supervisor" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund);
fi
previous='';
if [[ -L "$DEPLOY_ROOT/current" ]]; then
  previous=$(readlink -f "$DEPLOY_ROOT/current");
  [[ "$previous" = "$DEPLOY_ROOT/releases/"* && -f "$previous/.success" ]] || fail 'Invalid current release';
elif [[ -e "$DEPLOY_ROOT/current" ]]; then
  fail 'current must be a release symlink';
fi
if [[ -e "$target" ]]; then
  [[ -f "$target/.success" && ! -L "$target" ]] || fail 'Release already exists and is incomplete; use a new ID';
  validate_release "$target";
else
  mkdir "$target";
  cp -R "$3/." "$target/";
  (cd "$target" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund);
  validate_release "$target";
fi

recover() {
  local result=$?;
  trap - ERR;
  echo 'Deployment failed; restoring previous release' >&2;
  if [[ -n "$previous" ]]; then
    switch_current "$previous";
    if start_release "$previous" && verify_release "$previous"; then
      save_processes "$previous";
      echo 'Previous release restored' >&2;
    else
      echo 'CRITICAL: previous release recovery failed' >&2;
    fi
  else
    "$NODE_BIN" "$PM2_CLI" delete ooverse-web-server || true;
    if [[ -L "$DEPLOY_ROOT/current" && "$(readlink -f "$DEPLOY_ROOT/current")" = "$target" ]]; then
      rm -- "$DEPLOY_ROOT/current";
    fi
    save_processes "$target";
  fi
  exit "$result";
}
trap recover ERR;
switch_current "$target";
start_release "$target";
verify_release "$target";
save_processes "$target";
touch "$target/.success";
trap - ERR;

# 仅清理本部署根目录下已成功发布的真实目录；当前版本始终保留。
mapfile -t releases < <(find "$DEPLOY_ROOT/releases" -mindepth 2 -maxdepth 2 -name .success -printf '%T@ %h\n' | sort -rn | cut -d ' ' -f 2-);
kept=1;
for directory in "${releases[@]}"; do
  [[ "$directory" != "$target" ]] || continue;
  if (( kept < 3 )); then
    kept=$((kept + 1));
    continue;
  fi
  resolved=$(realpath -e "$directory");
  [[ "$resolved" = "$DEPLOY_ROOT/releases/"* && ! -L "$directory" ]] || fail 'Unsafe cleanup path';
  rm -rf -- "$resolved";
done
printf 'Deployment ready: %s\n' "$target";
