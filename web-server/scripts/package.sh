#!/usr/bin/env bash
set -Eeuo pipefail
[[ $# = 1 ]] || { echo 'Usage: bash package.sh /absolute/output-directory' >&2; exit 1; };
[[ "$1" = /* && ! -e "$1" ]] || { echo 'Output must be an absolute, new directory' >&2; exit 1; };
repo=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd);
output="$1";
for project in cost-operation digital-map-cost ioc operation-map; do
  [[ -f "$repo/ooverse/$project/index.html" ]] || { echo "Missing $project build; run .cloudbuild/build.sh first" >&2; exit 1; };
done
mkdir -p "$output/assets";
cp "$repo/web-server/package.json" "$repo/web-server/package-lock.json" "$repo/web-server/ecosystem.config.cjs" "$output/";
cp -R "$repo/web-server/src" "$repo/web-server/config" "$repo/web-server/public" "$repo/web-server/scripts" "$output/";
for project in cost-operation digital-map-cost ioc operation-map; do
  cp -R "$repo/ooverse/$project" "$output/assets/";
done
printf 'Package prepared: %s\n' "$output";
