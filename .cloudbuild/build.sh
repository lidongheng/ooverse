#!/bin/sh
# 任意一步失败就停止，下面按实际构建顺序执行。
set -e
cd "$(dirname "$0")/.."

case "$PROFILE" in
  sit) BUILD_SCRIPT='build:sit' ;;
  uat) BUILD_SCRIPT='build:uat' ;;
  prod) BUILD_SCRIPT='build' ;;
  *) echo '请设置 PROFILE：sit、uat 或 prod'; exit 1 ;;
esac

# 在流水线日志里显示容器环境，不需要提前猜构建机的系统和架构。
# uname -sm 输出系统和机器架构；process.arch 输出当前 Node 的运行架构。
echo '构建容器的系统和机器架构：'
uname -sm
echo '构建容器的 Node 版本和运行架构：'
node --version
node -p 'process.arch'
echo '构建容器的 npm 版本：'
npm --version

if [ "$(uname -sm)" != 'Linux x86_64' ] || [ "$(node --version)" != 'v22.23.5' ]; then
  echo '构建机需要 Linux x64 和 Node.js v22.23.5'
  exit 1
fi

echo '1. 合并并校验 Node 离线安装包'
# 分片预先放在本脚本同目录，固定为 part000～part033，不依赖 manifest。
node .cloudbuild/merge-node.cjs
xz -t .cloudbuild/node-runtime/node-v22.23.5-linux-x64.tar.xz

echo '2. 安装依赖并构建四个前端'
npm install --prefix cost-operation --include=dev --package-lock=false
npm install --prefix digital-map-cost --include=dev --package-lock=false
npm install --prefix ioc --include=dev --package-lock=false
npm install --prefix ndop-ops-console --include=dev --package-lock=false --no-save
npm --prefix cost-operation run "$BUILD_SCRIPT"
npm --prefix digital-map-cost run "$BUILD_SCRIPT"
npm --prefix ioc run "$BUILD_SCRIPT"
npm --prefix ndop-ops-console run "$BUILD_SCRIPT"

echo '3. 整理前端产物'
# 打包目录与源码隔离，ndop-ops-console/ 始终只存放源码。
rm -rf .cloudbuild/package
mkdir -p .cloudbuild/package/ooverse/ndop-ops-console/ndop-ops-console
cp -R ndop-ops-console/dist/network_resource/. .cloudbuild/package/ooverse/ndop-ops-console/ndop-ops-console/
if [ ! -f .cloudbuild/package/ooverse/ndop-ops-console/ndop-ops-console/index.html ]; then
  echo '缺少 ooverse/ndop-ops-console/ndop-ops-console/index.html'
  exit 1
fi
mkdir -p .cloudbuild/package/ooverse/cost-operation/cost-operation
mkdir -p .cloudbuild/package/ooverse/digital-map-cost/digital-map-cost
mkdir -p .cloudbuild/package/ooverse/ioc/ioc
cp -R cost-operation/dist/cost-operation/. .cloudbuild/package/ooverse/cost-operation/cost-operation/
cp -R digital-map-cost/dist/digital-map-cost/. .cloudbuild/package/ooverse/digital-map-cost/digital-map-cost/
cp -R ioc/dist/ioc/. .cloudbuild/package/ooverse/ioc/ioc/

echo '4. 安装 web-server 生产依赖'
mkdir -p .cloudbuild/package/ooverse/web-server
cp web-server/package.json .cloudbuild/package/ooverse/web-server/
cp -R web-server/src web-server/config web-server/public .cloudbuild/package/ooverse/web-server/
npm install --prefix .cloudbuild/package/ooverse/web-server --workspaces=false --omit=dev --package-lock=false --ignore-scripts
node .cloudbuild/package/ooverse/web-server/src/server.js --config .cloudbuild/package/ooverse/web-server/config/production.js --check

echo '5. 放入部署脚本和 Node 离线安装包'
mkdir -p .cloudbuild/package/ooverse/runtime
cp .cloudbuild/deploy.sh .cloudbuild/service.sh .cloudbuild/package/ooverse/
cp .cloudbuild/install-node.sh .cloudbuild/package/ooverse/runtime/
cp .cloudbuild/node-runtime/node-v22.23.5-linux-x64.tar.xz* .cloudbuild/package/ooverse/runtime/

echo '6. 打包'
rm -f ooverse.zip
(cd .cloudbuild/package && zip -r ../../ooverse.zip ooverse)
rm -rf .cloudbuild/node-runtime
echo '构建完成，请上传 ooverse.zip'
