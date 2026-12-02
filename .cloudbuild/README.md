# 构建机打包与宿主机发布

```text
构建机运行 build.sh
→ 构建四个前端
→ 安装包内 Express、Log4js、PM2 运行依赖
→ zip -r 生成压缩包
→ 上传到指定目录
→ 宿主机触发 deploy.sh
→ 解压到固定目录
→ PM2 启动或重启 8165 服务
```

## 两个入口

- `build.sh`：只在构建机运行，不启动 Express 或 PM2，不需要宿主机的部署目录。
- `deploy.sh`：假定的宿主机触发函数，接收压缩包路径和部署根目录，执行解压、校验及服务切换。宿主机不运行 npm install。
- `build_pnpm.sh`：从双方修改前的 Git 记录逐字恢复的原始 pnpm 构建脚本，只作为备份。
- `start.sh`、Dockerfile 和 `build_npm.sh` 保留为旧 Nginx 流程，不参与本次 zip 发布。

## 构建机

需要 Node 18、npm、zip，以及访问依赖源的网络。构建机和宿主机必须使用相同的操作系统、CPU 架构和 Node 主版本；要交付 Linux 宿主机，就在对应架构的 Linux 上构建，不上传 Windows 的 node_modules。

在 workspace 根目录运行：

```sh
PROFILE=sit sh .cloudbuild/build.sh
```

生产环境：

```sh
PROFILE=prod sh .cloudbuild/build.sh
```

支持 `sit`、`uat`、`prod`，分别调用前端的 `build:sit`、`build:uat`、`build`。无需传入 `DEPLOY_ROOT`、`RELEASE_ID` 或 `WEB_SERVER_NODE`。

保留工作区原有四条 `cp -R` 及两层同名目录。产物结构如下：

```text
ooverse/
├── cost-operation/cost-operation/
├── digital-map-cost/digital-map-cost/
├── ioc/ioc/
├── operation-map/operation-map/
├── web-server/
│   ├── package.json
│   ├── ecosystem.config.cjs
│   ├── src/
│   ├── config/
│   ├── public/
│   └── node_modules/          已安装的运行依赖，不含 Jest、Supertest
├── build-info.json           构建平台、架构及 Node 版本
└── deploy.sh
```

当前 `build.sh` 全部使用 npm：先安装根目录和四个前端项目的构建依赖，再通过 `npm --prefix 项目名 run` 构建。HTTP 服务的依赖在全新 `ooverse/web-server/` 内独立安装，不复制工作区的 node_modules：

```sh
cd ooverse/web-server
npm install --workspaces=false --omit=dev --package-lock=false --ignore-scripts --no-audit --no-fund
```

web-server 的直接依赖全部为精确版本，不使用 `^`、`~`；构建过程不要求或生成顶层 `package-lock.json`。当前入口不再使用 pnpm，根 `pnpm-lock.yaml` 留供日常 pnpm 开发及备份脚本使用。

最后执行 `zip -r ooverse.zip ooverse`，固定生成 `ooverse.zip`，不加时间戳或发布编号。压缩包带上运行依赖，宿主机解压后即可校验并启动，不再联网安装依赖。

## 手动上传模拟

把生成的 zip 和 `.cloudbuild/deploy.sh` 一起上传到宿主机的指定目录，例如 `/upload/`。然后以有部署目录写权限的非 root 用户执行：

```sh
sh /upload/deploy.sh \
  /upload/ooverse.zip \
  /opt/ooverse-web
```

这是宿主机解压触发函数的模拟入口。接入真实平台时，让触发函数调用同样的命令，传入压缩包和部署目录。正式解压位置固定为部署根目录下的 `ooverse/`，没有版本号或时间戳目录。

宿主机需要 Node 18、unzip、curl、flock、GNU coreutils/findutils，触发函数的 PATH 中必须能找到 Node 18。Node 本身不打进 zip，PM2 则使用包内依赖，不需要全局安装。

## 宿主机目录与服务切换

```text
/opt/ooverse-web/
├── ooverse/
│   ├── cost-operation/cost-operation/
│   ├── digital-map-cost/digital-map-cost/
│   ├── ioc/ioc/
│   ├── operation-map/operation-map/
│   └── web-server/
├── logs/                     独立保存的业务日志
├── supervisor/node_modules/  从包内复制的稳定 PM2 依赖
└── pm2/                      PM2_HOME 与管理状态
```

`deploy.sh` 先解压到临时 `.incoming/` 并校验产物，再停止服务、替换固定 `ooverse/` 目录、启动 PM2 并检查 `/readyz`。本次替换期间暂存的 `.previous/` 只用于失败恢复，成功后立即删除，不保留历史版本、`releases/` 或 `current` 链接。

生产配置按解压目录固定读取同级的前端项目，不使用 `WEB_SERVER_ASSET_ROOT`；日志固定写入部署根目录的 `logs/`。本地 `npm start` 仍读取各项目的 `dist/项目名/`。

网关按生产 `/esee-page`、UAT `/esee-pageC` 前缀转发到对应宿主机的 8165，页面示例：

```text
https://example.com/esee-page/ooverse/cost-operation/cost-operation/#/roleSelect
https://example.com/esee-pageC/ooverse/cost-operation/cost-operation/#/roleSelect
```

服务显式挂载 `/esee-page`、`/esee-pageC`，也兼容网关转发时移除前缀；前端静态资源及异步分包使用相对路径。本地地址为 `http://localhost:8165/ooverse/cost-operation/#/roleSelect`。

按现有目录布局，分别在生产和 UAT 宿主机运行：

```sh
# 生产
sh /upload/deploy.sh /upload/ooverse.zip /var/www/html/esee-page
# UAT
sh /upload/deploy.sh /upload/ooverse.zip /var/www/htmlC/esee-pageC
```

第二个参数是磁盘部署根目录，包内固定 `ooverse/` 放在它下面。生产页面入口为 `/var/www/html/esee-page/ooverse/cost-operation/cost-operation/index.html`，UAT 为 `/var/www/htmlC/esee-pageC/ooverse/cost-operation/cost-operation/index.html`。URL 前缀由 Express 挂载配置处理，不会重复拼入磁盘路径。这里的目录布局沿用 Nginx 静态资源的位置；网关需将请求转发到 Express，而非继续只用静态目录返回文件。

## 宿主机重启后手动恢复

本项目不配置 systemd 或其他开机启动入口。宿主机重启后，人工使用已上传的 `ooverse.zip` 再次运行部署脚本：

```sh
node --version
sh /upload/deploy.sh /upload/ooverse.zip /opt/ooverse-web
curl --fail http://127.0.0.1:8165/readyz
```

确认当前 Shell 使用 Node 18，并以部署用户执行。停止服务和日志查询见 [web-server README](../web-server/README.md)。真实 Linux 发布、网关及重启后人工重新部署需要在目标机器验收，本机模拟不代表这些项目已完成。
