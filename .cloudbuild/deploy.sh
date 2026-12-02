#!/bin/sh
set -ex

if [ "$#" -ne 2 ]; then
  echo '用法: sh deploy.sh /上传目录/产物.zip /宿主机部署根目录'
  exit 1
fi
ARCHIVE="$(realpath -e "$1")"
test -f "${ARCHIVE}"
case "$2" in
  /) echo "部署目录不能为根目录"; exit 1 ;;
  /*) ;;
  *) echo "部署目录必须为绝对路径"; exit 1 ;;
esac
if [ "$(id -u)" -eq 0 ]; then
  echo "请使用有部署目录写权限的非 root 用户执行"
  exit 1
fi
NODE_BIN="$(node -p 'process.execPath')"
if [ "$("${NODE_BIN}" -p 'process.versions.node.split(".")[0]')" != "18" ]; then
  echo "宿主机必须使用 Node 18"
  exit 1
fi
command -v unzip
mkdir -p "$2"
DEPLOY_ROOT="$(realpath -e "$2")"
exec 9>"${DEPLOY_ROOT}/.deploy.lock"
flock -n 9
PACKAGE_DIRECTORY="${DEPLOY_ROOT}/ooverse"
SERVER_DIRECTORY="${PACKAGE_DIRECTORY}/web-server"
INCOMING="${DEPLOY_ROOT}/.incoming"
PREVIOUS="${DEPLOY_ROOT}/.previous"
for directory in "${PACKAGE_DIRECTORY}" "${INCOMING}" "${PREVIOUS}"; do
  if [ -L "${directory}" ]; then
    echo "部署目录不能为符号链接: ${directory}"
    exit 1
  fi
done
if [ -e "${PREVIOUS}" ]; then
  echo "发现未清理的临时恢复目录，请先检查 ${PREVIOUS}"
  exit 1
fi
# 临时目录只用于本次解压和失败恢复；正式路径没有版本号，也不保留历史目录。
rm -rf -- "${INCOMING}"
mkdir -p "${INCOMING}" "${DEPLOY_ROOT}/logs" "${DEPLOY_ROOT}/pm2"

echo "======== extract artifact ========"
unzip -Z1 "${ARCHIVE}" > "${INCOMING}/.archive-entries"
while IFS= read -r entry; do
  case "${entry}" in
    ooverse/*) ;;
    *) echo "非法归档路径: ${entry}"; exit 1 ;;
  esac
  case "/${entry}/" in
    */../*|*/./*) echo "非法归档路径: ${entry}"; exit 1 ;;
  esac
done < "${INCOMING}/.archive-entries"
unzip -q "${ARCHIVE}" -d "${INCOMING}"
STAGED_SERVER="${INCOMING}/ooverse/web-server"
test -f "${STAGED_SERVER}/node_modules/pm2/bin/pm2"
test -f "${STAGED_SERVER}/node_modules/express/package.json"
"${NODE_BIN}" - "${INCOMING}/ooverse/build-info.json" <<'NODE'
const fs = require('node:fs');
const info = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
if (info.platform !== process.platform || info.arch !== process.arch
  || info.nodeMajor !== process.versions.node.split('.')[0]) {
  throw new Error('构建机和宿主机的系统、CPU 架构及 Node 主版本必须一致');
}
NODE
"${NODE_BIN}" "${STAGED_SERVER}/src/server.js" --config "${STAGED_SERVER}/config/production.js" --check

export PM2_HOME="${DEPLOY_ROOT}/pm2"
export NODE_ENV=production
export TZ=UTC
PM2_CLI="${DEPLOY_ROOT}/supervisor/node_modules/pm2/bin/pm2"
# PM2 独立于被覆盖的应用目录，不需要宿主机联网安装或全局安装。
if [ ! -f "${PM2_CLI}" ]; then
  mkdir -p "${DEPLOY_ROOT}/supervisor/node_modules"
  cp -R "${STAGED_SERVER}/node_modules/." "${DEPLOY_ROOT}/supervisor/node_modules/"
fi
SERVICE_STATE="$("${NODE_BIN}" "${PM2_CLI}" jlist | "${NODE_BIN}" -e '
  let input = "";
  process.stdin.on("data", (chunk) => { input += chunk; });
  process.stdin.on("end", () => {
    const app = JSON.parse(input).find((item) => item.name === "ooverse-web-server");
    if (app === undefined) { console.log("missing"); return; }
    console.log(app.pm2_env.status);
  });
')"
HAD_PACKAGE=0
INSTALLED=0
if [ -d "${PACKAGE_DIRECTORY}" ]; then HAD_PACKAGE=1; fi

start_service() {
  "${NODE_BIN}" "${PM2_CLI}" startOrRestart "${SERVER_DIRECTORY}/ecosystem.config.cjs" --only ooverse-web-server --update-env
}

verify_service() {
  attempt=0
  while [ "${attempt}" -lt 20 ]; do
    if curl --fail --silent --max-time 2 http://127.0.0.1:8135/readyz >/dev/null; then
      if "${NODE_BIN}" "${PM2_CLI}" jlist | "${NODE_BIN}" -e '
        let input = "";
        process.stdin.on("data", (chunk) => { input += chunk; });
        process.stdin.on("end", () => {
          const app = JSON.parse(input).find((item) => item.name === "ooverse-web-server");
          process.exit(app && app.pm2_env.status === "online" && app.pm2_env.pm_cwd === process.argv[1] ? 0 : 1);
        });
      ' "${SERVER_DIRECTORY}"; then return 0; fi
    fi
    attempt=$((attempt + 1))
    sleep 1
  done
  return 1
}

recover() {
  result=$?
  trap - 0
  echo "发布失败，恢复本次替换前的目录"
  if [ "${INSTALLED}" -eq 1 ]; then
    "${NODE_BIN}" "${PM2_CLI}" delete ooverse-web-server || true
    rm -rf -- "${PACKAGE_DIRECTORY}"
  fi
  if [ -d "${PREVIOUS}" ]; then
    mv "${PREVIOUS}" "${PACKAGE_DIRECTORY}"
  fi
  if [ "${SERVICE_STATE}" = online ] && [ "${HAD_PACKAGE}" -eq 1 ]; then
    if start_service && verify_service; then
      "${NODE_BIN}" "${PM2_CLI}" save --force
    else
      echo "服务恢复失败，请检查 PM2 和日志"
    fi
  else
    "${NODE_BIN}" "${PM2_CLI}" save --force
  fi
  rm -rf -- "${INCOMING}"
  exit "${result}"
}

trap recover 0
trap 'exit 130' INT
trap 'exit 143' TERM
if [ "${SERVICE_STATE}" != missing ]; then
  "${NODE_BIN}" "${PM2_CLI}" stop ooverse-web-server
fi
if [ "${HAD_PACKAGE}" -eq 1 ]; then
  mv "${PACKAGE_DIRECTORY}" "${PREVIOUS}"
fi
mv "${INCOMING}/ooverse" "${PACKAGE_DIRECTORY}"
INSTALLED=1
start_service
verify_service
"${NODE_BIN}" "${PM2_CLI}" save --force
trap - 0 INT TERM
rm -rf -- "${PREVIOUS}" "${INCOMING}"
echo "宿主机服务部署完成: ${SERVER_DIRECTORY}，端口 8135"
