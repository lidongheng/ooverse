#!/bin/sh
set -ex

echo "======== check profile ========"
echo "PROFILE: ${PROFILE}"
if [ -z "${PROFILE}" ]; then
  echo "必须设置 PROFILE，支持 sit、uat、prod"
  exit 1
fi
if [ "${PROFILE}" = "sit" ]; then
  BUILD_SCRIPT="build:sit"
elif [ "${PROFILE}" = "uat" ]; then
  BUILD_SCRIPT="build:uat"
elif [ "${PROFILE}" = "prod" ]; then
  BUILD_SCRIPT="build"
else
  echo "不支持的 PROFILE: ${PROFILE}"
  exit 1
fi

echo "======== check build environment ========"
node --version
npm --version
if [ "$(node -p 'process.versions.node.split(".")[0]')" != "18" ]; then
  echo "请使用 Node 18 安装打包运行依赖"
  exit 1
fi
command -v zip
echo "======== npm install workspace dependencies ========"
npm install --include=dev --workspaces=false --package-lock=false --no-audit --no-fund
for project in cost-operation digital-map-cost ioc operation-map; do
  echo "======== npm install ${project} ========"
  (cd "${project}" && npm install --include=dev --workspaces=false --package-lock=false --no-audit --no-fund)
done

echo "======== build cost-operation ========"
npm --prefix cost-operation run "${BUILD_SCRIPT}"
echo "======== build digital-map-cost ========"
npm --prefix digital-map-cost run "${BUILD_SCRIPT}"
echo "======== build ioc ========"
npm --prefix ioc run "${BUILD_SCRIPT}"
echo "======== build operation-map ========"
npm --prefix operation-map run "${BUILD_SCRIPT}"

echo "======== prepare ooverse directory ========"
# 仅清理构建机的临时产物目录，不包含宿主机的运行目录和日志。
rm -rf ooverse
mkdir -p ooverse/cost-operation/cost-operation
mkdir -p ooverse/digital-map-cost/digital-map-cost
mkdir -p ooverse/ioc/ioc
mkdir -p ooverse/operation-map/operation-map

echo "======== copy cost-operation ========"
cp -R cost-operation/dist/cost-operation/. ooverse/cost-operation/cost-operation/
echo "======== copy digital-map-cost ========"
cp -R digital-map-cost/dist/digital-map-cost/. ooverse/digital-map-cost/digital-map-cost/
echo "======== copy ioc ========"
cp -R ioc/dist/ioc/. ooverse/ioc/ioc/
echo "======== copy operation-map ========"
cp -R operation-map/dist/operation-map/. ooverse/operation-map/operation-map/

echo "======== check frontend entries ========"
for project in cost-operation digital-map-cost ioc operation-map; do
  test -f "ooverse/${project}/${project}/index.html"
done
for entry in cost asset express; do
  test -f "ooverse/ioc/ioc/${entry}.html"
done

echo "======== install packaged web-server ========"
mkdir -p ooverse/web-server
cp web-server/package.json web-server/ecosystem.config.cjs ooverse/web-server/
cp -R web-server/src web-server/config web-server/public ooverse/web-server/
# 在全新的产物目录内独立安装，不复制构建工作区中的 node_modules。
(cd ooverse/web-server && npm install --workspaces=false --omit=dev --package-lock=false --ignore-scripts --no-audit --no-fund)
test -f ooverse/web-server/node_modules/express/package.json
test -f ooverse/web-server/node_modules/pm2/bin/pm2
cp .cloudbuild/deploy.sh ooverse/deploy.sh
cp web-server/scripts/install-systemd.sh ooverse/install-systemd.sh
export PROFILE
# 随包记录构建平台；宿主机解压后检查系统、CPU 架构和 Node 主版本。
node <<'NODE'
const fs = require('node:fs');
const path = require('node:path');
const packageRoot = fs.realpathSync('ooverse/web-server');
// 包内链接只能指向包内文件，否则上传后会丢失构建机上的依赖。
const checkLinks = (directory) => {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const filename = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) {
      const target = fs.realpathSync(filename);
      if (!target.startsWith(`${packageRoot}${path.sep}`)) {
        throw new Error(`运行依赖不能链接到压缩包以外: ${filename}`);
      }
    } else if (entry.isDirectory()) {
      checkLinks(filename);
    }
  }
};
checkLinks(path.join(packageRoot, 'node_modules'));
fs.writeFileSync('ooverse/build-info.json', JSON.stringify({
  profile: process.env.PROFILE,
  platform: process.platform,
  arch: process.arch,
  nodeMajor: process.versions.node.split('.')[0],
  builtAt: new Date().toISOString()
}, null, 2));
NODE

echo "======== zip artifact ========"
ARCHIVE='ooverse.zip'
# zip 会追加同名旧包，先删除本轮目标，避免残留已删除的文件。
rm -f "${ARCHIVE}"
zip -r "${ARCHIVE}" ooverse
echo "构建完成，请上传 ${ARCHIVE}，由宿主机执行 deploy.sh；构建机不启动服务。"
