# web-server

Node.js 18 + Express 5 静态 HTTP 服务，监听 `0.0.0.0:8165`。生产由 Linux 宿主机上的 PM2 守护；机器重启后由人工重新执行部署脚本恢复服务，不配置 systemd 开机启动。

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

## 本地与 Linux 访问路径

环境通过启动命令明确选择配置文件，不靠资源目录环境变量推断：`npm start` 使用 `config/local.js`；构建机的 `.cloudbuild/build.sh` 只生成 zip；宿主机的 `.cloudbuild/deploy.sh` 解压后启动 PM2，固定使用 `config/production.js`。`PROFILE=sit/uat/prod` 决定前端构建环境，这三个 Linux 环境都使用生产 HTTP 配置。

本地使用 `config/local.js`，项目名只出现一层：

```text
http://localhost:8165/ooverse/cost-operation/#/roleSelect
```

Linux 使用 `config/production.js`，四个项目统一使用两层项目名。生产前缀为 `/esee-page`，UAT 前缀为 `/esee-pageC`，网关转发到服务的 8165 端口：

```text
https://example.com/esee-page/ooverse/cost-operation/cost-operation/#/roleSelect
https://example.com/esee-pageC/ooverse/cost-operation/cost-operation/#/roleSelect
```

生产配置的 `mountPaths: ['/esee-page', '/esee-pageC', '/']` 显式支持这两个前缀，也支持网关转发时移除前缀。`PROFILE` 选择前端构建环境，两种 Linux 前缀使用同一份 HTTP 配置；本地仍使用单层项目名和无网关前缀的地址。

URL 前缀和磁盘目录分别配置。按你提供的部署目录，宿主机调用方式如下（两个环境分别在各自的宿主机执行）：

| 环境 | URL 前缀 | deploy.sh 第二个参数 | cost-operation 入口文件 |
| --- | --- | --- | --- |
| 生产 | `/esee-page` | `/var/www/html/esee-page` | `/var/www/html/esee-page/ooverse/cost-operation/cost-operation/index.html` |
| UAT | `/esee-pageC` | `/var/www/htmlC/esee-pageC` | `/var/www/htmlC/esee-pageC/ooverse/cost-operation/cost-operation/index.html` |

部署脚本将包解压到第二个参数下的固定 `ooverse/` 目录。Express 根据配置中的绝对磁盘路径读取文件；URL 上的 `/esee-page` 或 `/esee-pageC` 只是路由挂载前缀，不会再拼进该磁盘路径。

四个前端构建配置使用相对资源路径，HTML、JS/CSS 和异步分包会沿浏览器当前目录加载。必须重新构建前端产物后发布，旧产物写死的 `/ooverse/` 资源路径无法适配网关前缀。`#/roleSelect` 属于 Vue Hash 路由，不会发送给 HTTP 服务。

生产日志网页地址为 `https://example.com/esee-page/admin/logs/`，UAT 为 `https://example.com/esee-pageC/admin/logs/`。日志页资源和查询接口也使用相对路径；缺少目录末尾 `/` 时，服务通过相对重定向补齐，保留外部网关前缀。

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

以部署用户执行以下命令停止服务。Node 路径使用初始化时实际记录的绝对路径：

```sh
export PM2_HOME=/opt/ooverse-web/pm2
/home/ooverse/.nvm/versions/node/v18.20.8/bin/node \
  /opt/ooverse-web/supervisor/node_modules/pm2/bin/pm2 stop ooverse-web-server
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

## 构建、上传与宿主机发布

详细流程见 [构建和部署说明](../.cloudbuild/README.md)。两个入口的职责如下：

| 执行位置 | 入口 | 工作 |
| --- | --- | --- |
| Linux 构建机 | `.cloudbuild/build.sh` | 编译四个前端，在产物中安装运行依赖，生成 zip |
| Linux 宿主机 | `.cloudbuild/deploy.sh` | 解压 zip，校验产物，使用包内 PM2 启动或重启服务 |

构建机在 workspace 根目录运行；当前入口使用 npm 安装和构建，原始 pnpm 脚本备份在 `.cloudbuild/build_pnpm.sh`：

```sh
PROFILE=prod sh .cloudbuild/build.sh
```

测试和验收分别使用 `PROFILE=sit`、`PROFILE=uat`。构建机需要 Node 18、npm、zip，且系统和 CPU 架构与宿主机一致。脚本保留四条复制命令的两层同名项目目录，不在构建机启动服务。

Express、Log4js、PM2 安装到全新 `ooverse/web-server/node_modules/` 并随固定名称的 `ooverse.zip` 交付，不加时间戳。dependencies 和 devDependencies 使用精确版本，不使用 `^`、`~`。构建和生产依赖安装使用 `npm install --package-lock=false`，不依赖顶层 `package-lock.json`；当前入口不读取 pnpm 锁文件。精确版本固定直接依赖，间接依赖仍按上游声明解析。

把 zip 和 `.cloudbuild/deploy.sh` 上传到宿主机，再模拟解压触发函数：

```sh
sh /upload/deploy.sh \
  /upload/ooverse.zip \
  /opt/ooverse-web
```

第一个参数是上传的压缩包，第二个参数是宿主机部署根目录。宿主机需要 Node 18、unzip、curl、flock 和 GNU coreutils/findutils；触发函数的 PATH 必须能找到 Node 18，不需要再运行 npm install，也不需要全局 PM2。

解压目录固定为 `部署根目录/ooverse/`，没有版本号、时间戳或 current 链接。包含四个两层同名项目目录，以及带运行依赖的 `web-server/`。生产配置直接读取该结构：

- 页面资源：`ooverse/项目名/项目名/`。
- 服务代码：`ooverse/web-server/`。
- 业务日志：部署根目录的 `logs/`，不会被重新解压覆盖。
- PM2：部署根目录的 `supervisor/node_modules/` 和 `pm2/`。

不使用 `WEB_SERVER_ASSET_ROOT` 或 `WEB_SERVER_LOG_DIRECTORY`。`deploy.sh` 检查构建平台、入口文件和 `/readyz`，在替换期间用 `.incoming/` 和 `.previous/` 临时目录做校验及失败恢复，成功后清理，不保留历史版本。单实例重启存在短暂中断。

PM2 使用单实例 fork、关闭 watch、自动重启退避、512 MiB 内存重启。应用退出期限 10 秒，PM2 期限 15 秒；请求头、请求、Keep-Alive 超时分别为 15、60、5 秒。

## 宿主机重启后人工恢复

本项目不配置 systemd 或其他开机启动入口。宿主机重启后，PM2 和 Express 都会停止；机器上的日志和固定部署目录会保留。重新使用已上传的压缩包和部署入口启动服务：

```sh
node --version
sh /upload/deploy.sh /upload/ooverse.zip /opt/ooverse-web
curl --fail http://127.0.0.1:8165/readyz
```

执行前确认当前 Shell 的 `node --version` 为 18.x，并以有部署目录写权限的部署用户运行。部署脚本会启动 PM2 并检查 `/readyz`；无需另外执行 `pm2 resurrect` 或 systemd 命令。

## 验证边界

测试依赖固定为 Jest 27.5.1 和 Supertest 7.3.2。`npm test` 覆盖本地和生产路径、网关前缀、相对资源、配置文件定位、缓存/gzip/HEAD/条件请求、404、就绪检查、日志筛选分页/滚动/清理、端口冲突和退出落盘。ES Modules 通过 `--experimental-vm-modules` 运行；完整测试需要先停止占用 8165 的本地服务。

本机可模拟构建、zip 传输、宿主机解压及 PM2 操作；真实 Linux 的依赖兼容、平台触发函数、PM2 异常恢复、网关及重启后人工重新部署必须在目标机器验收。
