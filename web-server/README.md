# @ooverse/web-server

这是一个 Express 静态文件服务，负责替代 Nginx 为四个前端项目提供已构建的网页文件，并提供免登录的日志查询页面。

## 运行信息

- Node.js：22.23.5
- 监听地址：0.0.0.0:8165
- 生产目录：部署根目录下的 ooverse/
- 日志目录：部署根目录下的 logs/
- 生产网关前缀：/esee-page
- UAT 网关前缀：/esee-pageC
- 运行账户：smartit
- Node.js 固定位置：/data01/nodejs/node-v22.23.5/bin/node

生产配置中 ooverse 的静态目录、日志目录及同级外部项目目录由 web-server/config/production.js 根据配置文件位置计算，不通过环境变量覆盖。前端路由继续使用 Hash 路由；# 之后的内容由浏览器处理，不会发送给 HTTP 服务。缺少的页面和资源返回 404，不会返回一个兜底 HTML。

| URL 中的项目路径 | 发布目录 | 页面入口 |
| --- | --- | --- |
| /ooverse/cost-operation/cost-operation/ | ooverse/cost-operation/cost-operation/ | index.html |
| /ooverse/digital-map-cost/digital-map-cost/ | ooverse/digital-map-cost/digital-map-cost/ | index.html |
| /ooverse/ioc/ioc/ | ooverse/ioc/ioc/ | index.html、cost.html、asset.html、express.html |

例如，https://host/esee-page/ooverse/cost-operation/cost-operation/#/roleSelect 在网关保留前缀或去掉前缀后，都能映射到对应页面。UAT 地址使用 /esee-pageC。operation-map 已删除，旧 URL 返回 404。

## 外部静态项目 network_resource

生产环境访问地址：`https://你的域名/esee-page/network_resource/`。网关将请求转发到 8165；保留完整路径或仅去掉 `/esee-page` 均可访问。省略末尾 `/` 时会相对重定向补齐。

`externalStatic` 将 `/network_resource/` 映射到 ooverse 同级的 `network_resource/`，随应用的实际部署目录区分环境，不根据访问 URL 切换磁盘目录：

| 环境 | ooverse 部署目录 | 外部项目目录 | 访问路径 |
| --- | --- | --- | --- |
| UAT | /data01/esee/nginx/htmlC/esee-pageC/ooverse/ | /data01/esee/nginx/htmlC/esee-pageC/network_resource/ | /esee-pageC/network_resource/index.html |
| 其他环境 | /data01/esee/nginx/html/esee-page/ooverse/ | /data01/esee/nginx/html/esee-page/network_resource/ | /esee-page/network_resource/index.html |

目录首页使用 `index.html`，子路径直接对应目录内文件。例如 `/esee-page/network_resource/assets/app.js` 对应其他环境外部目录中的 `assets/app.js`。

network_resource 源码位于本仓库 ndop-ops-console/，当前为 Vue 3.5 模板。统一构建和发布后，静态产物仍位于 ooverse 同级。部署脚本在停止旧服务前检查 network_resource/index.html；Express 的启动与 /readyz 入口检查仍仅针对 projects 中的三个项目。静态请求缺少文件时返回 404，不提供 SPA 页面兜底、目录列表或隐藏文件访问。

本地先构建 ndop-ops-console，再通过 `/network_resource/` 访问 `ndop-ops-console/dist/network_resource/`。

## 构建、安装和部署

构建需要 Linux x64、Node.js v22.23.5、npm、zip、tar、xz 和 sha256sum。首次使用时，先把官方 Node.js v22.23.5 Linux x64 文件命名为 node-v22.23.5-linux-x64.tar.xz，在 Windows PowerShell 中切片：

~~~powershell
.\.cloudbuild\split.ps1 -FilePath 'D:\downloads\node-v22.23.5-linux-x64.tar.xz' -OutputDirectory '.\.cloudbuild\offline-node'
~~~

分片每个为 900 KiB，并带有原包和分片的 SHA-256 清单。提交分片和清单后，在 Linux x64 构建机运行：

~~~sh
PROFILE=prod sh .cloudbuild/build.sh
~~~

PROFILE 支持 sit、uat、prod，分别选择 build:sit、build:uat、build。构建会校验分片、重组 Node.js 归档、构建四个前端、安装 web-server 生产依赖，并生成完整的 ooverse.zip。完整 zip 手工上传，不需要再次分片。

目前仓库没有 Node.js 离线包或分片；拿到实际安装包并生成分片之前，主构建脚本会明确失败，不会下载或制作替代包。

宿主机需要先为 smartit 授予 /data01/nodejs 和部署目录写权限。首次安装 Node.js 时，把 zip 解压到临时位置，再运行其中的离线安装脚本：

~~~sh
unzip -q /upload/ooverse.zip -d /tmp/ooverse-node-install
sh /tmp/ooverse-node-install/ooverse/runtime/install-node.sh
~~~

首次发布时，先解压 zip，再运行临时目录中的部署脚本：

~~~sh
unzip -q /upload/ooverse.zip -d /tmp/ooverse-first-deploy
sh /tmp/ooverse-first-deploy/ooverse/deploy.sh /upload/ooverse.zip /var/www/html/esee-page
~~~

UAT 首次发布时将部署根目录改为 /var/www/htmlC/esee-pageC。后续发布直接调用部署目录中已安装的脚本：

~~~sh
sh /var/www/html/esee-page/ooverse/deploy.sh /upload/ooverse.zip /var/www/html/esee-page
sh /var/www/htmlC/esee-pageC/ooverse/deploy.sh /upload/ooverse.zip /var/www/htmlC/esee-pageC
~~~

UAT 示例部署根目录为 /var/www/htmlC/esee-pageC。部署目录固定，不带版本号；.incoming/ 只用于解压和校验新包，随后分别替换同级的 ooverse/ 与 network_resource/。替换后失败需要人工修正并重新部署，不自动回滚。日志、运行状态和守护脚本位于应用目录之外。

如果目标机仍在运行旧 PM2 服务，首次迁移前先用原来的 PM2 管理方式人工停止它。新部署脚本不会调用 PM2；如果 8165 仍被占用，新服务不能就绪，需要人工释放端口后重新启动。

## 服务管理

部署完成后使用宿主机的管理脚本：

~~~sh
sh /var/www/html/esee-page/supervisor/service.sh status /var/www/html/esee-page
sh /var/www/html/esee-page/supervisor/service.sh stop /var/www/html/esee-page
sh /var/www/html/esee-page/supervisor/service.sh start /var/www/html/esee-page
sh /var/www/html/esee-page/supervisor/service.sh restart /var/www/html/esee-page
~~~

Shell 守护脚本使用 nohup 脱离终端、用 flock 保证单实例。Node 异常退出后按 1、2、4、8、16、30 秒间隔重启；运行满 60 秒后重置间隔。每 5 秒检查 RSS，超过 512 MiB 时受控重启。Node 优雅退出最多等待 10 秒，守护脚本最多等待 15 秒。

本项目不配置 systemd 或开机启动。宿主机重启后要人工重新部署；守护脚本进程自身意外退出时也要人工运行 start。

## 日志和检查接口

- /healthz：进程存活检查。
- /readyz：就绪检查；配置的三个前端入口均可读时返回成功。
- /admin/logs/：免登录日志查询网页。
- /admin/api/logs：按日期、级别、分类、关键词和游标查询日志。

日志由项目内的 src/logger.js 实现，以 JSON Lines 写入 logs/access.YYYY-MM-DD.log 和 logs/application.YYYY-MM-DD.log。access 日志对静态资源增加 `filePath` 绝对路径，包括 404 请求的目标路径；该字段由配置计算，不探测文件是否存在。日志统一使用 UTC 时间，网页按北京时间显示。单文件最多 50 MiB，每类保留 100 个归档，并清理 14 天前的归档。待写队列和单条日志有大小上限；日志写入失败会触发服务退出。

日志页不需要登录，能访问 8165 的人都能读取日志。系统不记录请求体、Cookie、Authorization 或完整查询参数。日志内容按纯文本显示。

## 测试与验收

web-server 使用 Jest 27.5.1 和 Supertest 7.1.4：

~~~sh
cd web-server
npm test
~~~

仓库内可验证应用逻辑、HTTP 行为、日志写入与查询。目标 Linux 上的 Node 离线安装权限、flock 守护、进程退避和内存重启、信号退出与人工重新发布仍需在实际宿主机验收；构建机或 Windows 上的脚本检查不能替代该验收。

## 文件入口

- src/app.js：Express 中间件、网关前缀处理、静态文件与管理页面。
- src/server.js：Node HTTP 服务、健康检查状态、信号处理和日志关闭。
- src/logger.js：自实现的 JSON Lines 写入、滚动、清理和关闭。
- src/log-query.js：按块倒序读取日志并分页。
- .cloudbuild/build.sh：Linux x64 主构建入口。
- .cloudbuild/deploy.sh：解压、校验、停止、替换和启动。
- .cloudbuild/service.sh：nohup + flock 守护和服务控制。
- .cloudbuild/split.ps1：离线 Node.js 安装包切片工具。
- .cloudbuild/build_pnpm.sh：旧版构建备份，包含已删除的 operation-map，只供查阅，不用于新构建。

迁移首次发布须备份原 network_resource 目录，并使用新 ZIP 解压出的 ooverse/deploy.sh；旧版部署脚本不会安装新增的同级目录。模板发布将替换现有静态内容，不代表原业务已迁移。详细命令见 .cloudbuild/README.md。
