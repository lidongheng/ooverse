# web-server

Node.js 18 + Express 5 静态 HTTP 服务，监听 `0.0.0.0:8165`。生产采用 Linux 虚机、单实例 PM2 和 systemd，保留现有 Nginx Docker 流程。

## 本地运行

在 workspace 根目录安装依赖：

```sh
pnpm install --frozen-lockfile
```

先使用各前端原有命令构建产物。服务要求以下入口全部存在，缺少时拒绝启动：

| URL | 构建目录 | 入口 |
| --- | --- | --- |
| `/ooverse/cost-operation/` | `cost-operation/dist/cost-operation/` | index.html |
| `/ooverse/digital-map-cost/` | `digital-map-cost/dist/digital-map-cost/` | index.html |
| `/ooverse/ioc/` | `ioc/dist/ioc/` | index.html、cost.html、asset.html、express.html |
| `/ooverse/operation-map/` | `operation-map/dist/operation-map/` | index.html |

使用 nvm 切换 Node 18 后，在 `web-server` 目录运行：

```sh
npm start
npm test
```

Windows 本机已安装 nvm-windows 2.0.1，管理 Node 18.20.8、22.23.5，默认使用 22.23.5。新终端可执行 `nvm list`、`nvm use 18.20.8`、`nvm use 22.23.5`。如果需要保持其他项目使用 22，可以在 workspace 根目录直接运行：

```powershell
& "$env:NVM_HOME\installs\v18.20.8\node.exe" web-server/src/server.js --config web-server/config/local.js
& "$env:NVM_HOME\installs\v18.20.8\node.exe" --experimental-vm-modules web-server/node_modules/jest/bin/jest.js --config web-server/jest.config.js --runInBand
```

访问日志页面：`http://localhost:8165/admin/logs/`。本地日志保存到 `web-server/logs/`，不提交 Git。

## 停止服务

### 本地前台启动

通过 `npm start` 或直接执行 `node src/server.js` 在终端前台启动时，在启动服务的终端按 **Ctrl+C**。服务收到 SIGINT 后停止接收请求，等待现有连接结束并刷新日志；退出期限为 10 秒。

### 当前 Windows 后台进程

本次验收使用隐藏的后台进程启动服务，PID 记录在 `web-server/artifacts/local-server.pid`。在 workspace 根目录的 PowerShell 中执行以下命令，先检查 PID 仍对应预期的 Node 服务，再停止：

```powershell
$serverProcessId = [int](Get-Content .\web-server\artifacts\local-server.pid);
$serverProcess = Get-CimInstance Win32_Process -Filter "ProcessId=$serverProcessId";
$expectedNode = "$env:NVM_HOME\installs\v18.20.8\node.exe";
if (-not $serverProcess -or $serverProcess.ExecutablePath -ne $expectedNode -or $serverProcess.CommandLine -notmatch 'src/server.js --config config/local.js') {
  throw 'PID 文件未对应预期的本地服务，请先核对进程。';
}
Stop-Process -Id $serverProcessId;
```

`Stop-Process` 在 Windows 上直接终止进程，不经过应用的优雅退出流程。日常开发建议使用前台启动和 Ctrl+C；PID 文件仅用于本次后台验收进程，不是 `npm start` 自动生成的文件。

### Linux 生产服务

已经由 systemd 接管时，使用 systemd 停止或恢复服务：

```sh
sudo systemctl stop ooverse-web-server.service
sudo systemctl start ooverse-web-server.service
```

`stop` 停止本次运行，已启用的服务仍会在下次开机启动。需要同时取消开机启动时执行：

```sh
sudo systemctl disable --now ooverse-web-server.service
```

尚未由 systemd 接管、仅通过发布脚本启动 PM2 时，以部署用户执行以下命令。Node 路径使用初始化时实际记录的绝对路径：

```sh
export PM2_HOME=/opt/ooverse-web/pm2
/home/ooverse/.nvm/versions/node/v18.20.8/bin/node \
  /opt/ooverse-web/supervisor/node_modules/pm2/bin/pm2 stop ooverse-web-server
/home/ooverse/.nvm/versions/node/v18.20.8/bin/node \
  /opt/ooverse-web/supervisor/node_modules/pm2/bin/pm2 save --force
```

PM2 会通知应用优雅退出，并在 15 秒内等待进程结束。手动停止后可再次执行部署脚本恢复服务。不要仅终止生产 Node 子进程，PM2 会按守护配置自动重启它。

## HTTP 接口

- `GET /healthz`：进程存活，返回 200。
- `GET /readyz`：启动完成且全部入口可读时返回 200，否则返回 503。
- `GET /admin/logs/`：免登录日志页面，时间显示为北京时间。
- `GET /admin/api/logs?date=2026-12-01&category=application`：查询一个 UTC 日期的日志。`category` 必填，可选 `application`、`access`；可选 `level`、`keyword`、`cursor`。级别为 TRACE/DEBUG/INFO/WARN/ERROR/FATAL，关键词最长 200 字符。
- 查询响应为 `{ items, nextCursor }`，每页最多 100 条，最新在前；无记录时 `items` 为空。单次最多扫描约 8 MiB，无匹配时可能返回空页及后续游标。下一页必须携带原筛选条件；归档过期或查询过程中发生文件变动时可能返回 409，重新查询即可。
- 日志网页每 5 秒刷新，翻页自动暂停；不提供文件下载、删除、配置修改或实时流。
- `/` 和不存在的页面、资源返回 404。Hash 路由不需要 HTML 兜底。

HTML 和无版本资源重新验证；含构建哈希或时间戳的资源缓存一年。支持 gzip、HEAD、ETag 条件请求；不暴露源码、目录列表或隐藏文件。

日志页面免登录，能访问该端口的用户均可查询日志。日志不记录请求体、Cookie、Authorization、查询参数；管理接口与健康检查不产生访问日志。日志采用 Log4js JSON Lines，UTC 日期滚动，50 MiB 大小滚动，每类最多 100 个归档，并清理超过 14 天的归档。启动和每小时执行归档清理。PM2 的进程管理日志在独立 `pm2/` 目录，不属于网页业务日志。

## Linux 虚机初始化

要求 Bash 4+、GNU coreutils/findutils、curl、git、flock、systemd 和可访问依赖源的网络。以管理员身份创建专用用户和目录，以下以 `ooverse`、`/opt/ooverse-web` 为例：

```sh
sudo useradd --create-home --shell /bin/bash ooverse
sudo install -d -m 750 -o ooverse -g ooverse /opt/ooverse-web
```

把仓库或部署包交给该用户后，以 `ooverse` 身份执行：

```sh
bash web-server/scripts/bootstrap.sh /opt/ooverse-web
```

脚本安装官方 nvm-sh v0.40.3 和 Node 18 最新正式版本，打印 Node 解释器绝对路径。记录此路径，流水线和 systemd 使用它，不依赖登录 shell 加载 nvm。Node 18 已结束官方维护，本服务按既定运行环境保留 Node 18。

## 流水线打包与发布

在构建机先运行现有构建流程，整理四个项目的真实产物，再生成独立部署包：

```sh
PROFILE=prod bash .cloudbuild/build.sh
bash web-server/scripts/package.sh /absolute/artifacts/web-server-release
tar -czf /absolute/artifacts/web-server-release.tar.gz -C /absolute/artifacts/web-server-release .
```

打包输出目录必须尚不存在。部署包包含服务源码、配置、管理页面、脚本和四份产物，不包含 node_modules、日志或凭据。根 pnpm 锁文件用于 workspace；服务独立 `package-lock.json` 用于部署时 `npm ci`，与服务依赖版本同步维护，不需要全局 PM2。

将部署包解压到目标虚机的新目录，再由专用用户运行：

```sh
bash /absolute/package/scripts/deploy.sh \
  /opt/ooverse-web \
  20261201-build001 \
  /absolute/package \
  /home/ooverse/.nvm/versions/node/v18.20.8/bin/node
```

最后一个参数使用初始化脚本实际打印的路径。发布版本号只允许字母、数字、点、下划线和横线，最长 80 字符。

```text
/opt/ooverse-web/
├── releases/<版本>/     服务及该次发布的 assets/
├── current             当前版本链接
├── logs/               跨发布保留的业务日志
├── supervisor/         不随版本清理的锁定 PM2 依赖
└── pm2/                独立 PM2_HOME 与开机恢复快照
```

发布过程使用互斥锁：安装锁定依赖，检查配置和全部入口，原子切换 current，重启 PM2，检查 `/readyz` 与 PM2 实际运行目录，保存进程快照。重启失败恢复上一版本并返回非零退出码；首次发布失败则移除服务进程。安装或前置校验失败不会切换旧版本。

重复发布已成功的版本会复用原产物并重新校验、重启，不覆盖内容；失败残留的版本目录不复用，重新发布请使用新版本号。成功后保留当前版本及另外两个最近成功版本。单实例重启会有短暂中断。

手动回滚到仍保留的成功版本：

```sh
bash /absolute/package/scripts/rollback.sh \
  /opt/ooverse-web 20261201-build001 \
  /home/ooverse/.nvm/versions/node/v18.20.8/bin/node
```

生产配置要求 `WEB_SERVER_ASSET_ROOT`、`WEB_SERVER_LOG_DIRECTORY` 为绝对路径，由发布脚本和 PM2 配置注入；端口固定 8165。PM2 使用单实例 fork、关闭 watch、自动重启退避、512 MiB 内存重启。应用退出期限 10 秒，PM2 期限 15 秒；请求头、请求、Keep-Alive 超时分别为 15、60、5 秒。

## 开机恢复

首次发布成功后，以 root 安装 systemd 单元：

```sh
sudo bash /absolute/package/scripts/install-systemd.sh \
  ooverse /opt/ooverse-web \
  /home/ooverse/.nvm/versions/node/v18.20.8/bin/node
```

脚本启用 `ooverse-web-server.service`。首次把已运行的 PM2 交由 systemd 接管时，在维护窗口执行：

```sh
sudo -u ooverse env PM2_HOME=/opt/ooverse-web/pm2 \
  /home/ooverse/.nvm/versions/node/v18.20.8/bin/node \
  /opt/ooverse-web/supervisor/node_modules/pm2/bin/pm2 kill
sudo systemctl start ooverse-web-server.service
sudo systemctl status ooverse-web-server.service
curl --fail http://127.0.0.1:8165/readyz
```

后续流水线均以同一用户、同一部署根目录运行。升级 Node 解释器或 PM2 守护依赖属于机器维护操作，需要同步 systemd 配置并重新验证，不在普通前端发布中自动升级。

## 验证边界

测试依赖固定为 Jest 27.5.1 和 Supertest 7.3.2。

`npm test` 使用 Jest 执行测试与断言，Supertest 请求 Express 应用；ES Modules 测试通过 `--experimental-vm-modules` 运行，不增加 Babel 转译。使用临时产物验证四项目映射、IOC 多入口、缓存/gzip/HEAD/条件请求、404、就绪检查、缺失入口/非法配置、日志 UTF-8 分块读取、筛选分页、滚动改名、大小滚动、归档清理、端口冲突与退出落盘。子进程测试需要占用 8165，运行完整测试前请先停止本地服务。

Linux 实机另需验证专用用户权限、真实产物、PM2 异常恢复、首次和重复发布、发布失败恢复、手动回滚、三版本清理及开机恢复。没有目标虚机访问条件时，Bash 语法检查不代表这些集成场景已验证。
