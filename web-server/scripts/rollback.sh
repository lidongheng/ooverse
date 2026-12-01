#!/usr/bin/env bash
set -Eeuo pipefail
[[ $# = 3 ]] || { echo 'Usage: rollback.sh DEPLOY_ROOT RELEASE_ID NODE18_EXECUTABLE' >&2; exit 1; };
source "$(dirname "${BASH_SOURCE[0]}")/common.sh";
DEPLOY_ROOT="$1";
NODE_BIN="$3";
init_environment;
target=$(release_path "$2");
[[ -f "$target/.success" && ! -L "$target" && -L "$DEPLOY_ROOT/current" ]] || fail 'Unknown successful release';
previous=$(readlink -f "$DEPLOY_ROOT/current");
[[ "$previous" = "$DEPLOY_ROOT/releases/"* && -f "$previous/.success" ]] || fail 'Invalid current release';
validate_release "$target";
recover() {
  local result=$?;
  trap - ERR;
  echo 'Rollback failed; restoring current release' >&2;
  switch_current "$previous";
  start_release "$previous";
  verify_release "$previous";
  save_processes "$previous";
  exit "$result";
}
trap recover ERR;
switch_current "$target";
start_release "$target";
verify_release "$target";
save_processes "$target";
trap - ERR;
printf 'Rollback ready: %s\n' "$target";
