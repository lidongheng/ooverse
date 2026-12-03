# 构建与发布

这里有两条不同流程：Linux 虚机上的 Express 服务使用 build.sh 与 deploy.sh；现有 Docker/Nginx 静态站点流程仍使用 build_npm.sh 和 Dockerfile。

build.sh 按步骤直接执行；其他当前脚本使用函数组织逻辑，在文件末尾调用入口。阅读 deploy.sh、install-node.sh、service.sh 和 build_npm.sh 时，先看 main，再看对应函数；start.sh 直接调用 start_nginx。历史备份不参与当前流程，保留原样。

## Express 服务发布

构建机使用 Linux x64、Node.js 22.23.5 和 npm。它构建 cost-operation、digital-map-cost、ioc，并将 web-server 和生产依赖放入完整的 ooverse.zip。宿主机不执行 npm install。

### Node.js 离线包切片

构建和服务都要求 Node.js 22.23.5。代码仓库单文件限制小于 1 MB，因此先用 Windows PowerShell 将官方 Node.js Linux x64 安装包切成 900 KiB 分片：

~~~powershell
.\.cloudbuild\split.ps1 -FilePath 'D:\downloads\node-v22.23.5-linux-x64.tar.xz' -OutputDirectory '.\.cloudbuild\offline-node'
~~~

分片及 JSON 清单进入仓库，完整 tar.xz 不进入仓库。输出目录必须为空。当前没有实际 Node 安装包或分片；获得官方文件后再执行此步骤。

### 构建

在 workspace 根目录运行：

~~~sh
PROFILE=sit sh .cloudbuild/build.sh
PROFILE=uat sh .cloudbuild/build.sh
PROFILE=prod sh .cloudbuild/build.sh
~~~

PROFILE 分别对应三个前端项目的 build:sit、build:uat 和 build。脚本会检查 Linux x64 和 Node.js v22.23.5，逐片校验文件名、长度与 SHA-256，重组 tar.xz 并校验完整包，再构建三个前端、安装 web-server 的生产依赖，最后生成 ooverse.zip。构建过程不会启动服务。

build.sh 按 6 个步骤顺序执行。分片合并和哈希校验由 merge-node.cjs 完成，临时完整包写入 node-runtime/，该目录不会进入 Git；成功打包后删除。脚本中的 set -e 表示遇到错误立即停止。

缺少分片或分片损坏时构建会失败，不会下载或伪造 Node 安装包。完整 ooverse.zip 手工上传，不分片。

产物结构：

~~~text
ooverse/
├── cost-operation/cost-operation/
├── digital-map-cost/digital-map-cost/
├── ioc/ioc/
├── web-server/
│   ├── package.json
│   ├── src/
│   ├── config/
│   ├── public/
│   └── node_modules/          Express 生产依赖
├── runtime/
│   ├── install-node.sh
│   ├── node-v22.23.5-linux-x64.tar.xz
│   ├── node-v22.23.5-linux-x64.tar.xz.manifest.json
│   └── node-v22.23.5-linux-x64.tar.xz.sha256
├── service.sh
└── deploy.sh
~~~

### 宿主机首次安装 Node

宿主机账户为 smartit。系统管理员需要预先授予 smartit 对 /data01/nodejs 和部署根目录的写权限。先把完整 zip 解压到临时目录，再运行包内安装脚本：

~~~sh
unzip -q /upload/ooverse.zip -d /tmp/ooverse-node-install
sh /tmp/ooverse-node-install/ooverse/runtime/install-node.sh
~~~

安装位置固定为 /data01/nodejs/node-v22.23.5/bin/node。安装脚本离线校验 SHA-256、Linux x64 架构和最终版本；不使用 sudo、不联网，也不修改全局 PATH。已有正确版本时校验后退出；不同版本的非空安装目录拒绝覆盖。

### 部署

首次发布时，先把 zip 解压到临时目录，再以 smartit 身份运行其中的部署脚本。第一个参数是 zip 路径，第二个参数是固定部署根目录：

~~~sh
unzip -q /upload/ooverse.zip -d /tmp/ooverse-first-deploy
sh /tmp/ooverse-first-deploy/ooverse/deploy.sh /upload/ooverse.zip /var/www/html/esee-page
~~~

UAT 首次发布将部署根目录改为 `/var/www/htmlC/esee-pageC`。后续发布直接运行固定部署目录中已安装的脚本，不必再次解压脚本：

~~~sh
sh /var/www/html/esee-page/ooverse/deploy.sh /upload/ooverse.zip /var/www/html/esee-page
sh /var/www/htmlC/esee-pageC/ooverse/deploy.sh /upload/ooverse.zip /var/www/htmlC/esee-pageC
~~~

生产网关使用 /esee-page，UAT 使用 /esee-pageC；都转发到 8165。应用固定放在部署根目录下的 ooverse/，没有版本目录。日志、PID、锁和守护脚本放在部署根目录的独立目录中。

部署按顺序执行：解压到 .incoming/、校验新包、停止旧服务、替换 ooverse/、启动并等待 /readyz。脚本不做事务或自动回滚；替换后启动失败时，查看日志，修正问题后人工重新部署。

首次从旧 PM2 服务迁移时，先按旧方式人工停止 PM2。新入口不会调用 PM2；如果旧服务继续占用 8165，新服务拒绝启动。

## Shell 服务管理

部署根目录下的管理脚本为 supervisor/service.sh：

~~~sh
sh /var/www/html/esee-page/supervisor/service.sh status /var/www/html/esee-page
sh /var/www/html/esee-page/supervisor/service.sh start /var/www/html/esee-page
sh /var/www/html/esee-page/supervisor/service.sh stop /var/www/html/esee-page
sh /var/www/html/esee-page/supervisor/service.sh restart /var/www/html/esee-page
~~~

它用 nohup 脱离终端，用 flock 锁保证单实例。Node 异常退出按 1、2、4、8、16、30 秒退避重启，运行满 60 秒后重置间隔。每 5 秒检查 RSS，超过 512 MiB 时重启。应用优雅退出上限 10 秒，外层等待上限 15 秒。

不配置 systemd 或其他开机启动。机器重启后人工重新部署；守护脚本自身异常退出时人工运行 start。

## 保留的 Docker/Nginx 静态站点流程

原有 Nginx Docker 流程保留。它用 build_npm.sh 只整理三个前端的静态资源，然后构建 Docker 镜像；这条流程不生成 Express 服务发布包：

~~~sh
PROFILE=prod sh .cloudbuild/build_npm.sh
docker build --pull=false -f .cloudbuild/Dockerfile -t ooverse-web:local .
~~~

.cloudbuild/build.sh 是新的 Express 虚机发布主入口，不用来代替 Docker 的静态资源流程。

## 备份脚本

.cloudbuild/build_pnpm.sh 是此前保留的原始备份，内容不应修改。它包含已经删除的 operation-map，仅作为历史参考，不用于当前构建。

## 验收边界

Jest + Supertest 可以在 Node.js 22.23.5 下检查 HTTP、静态文件和日志行为。没有目标 Linux 主机时，不能声称已验证 smartit 权限、离线安装、flock 守护、进程恢复、RSS 重启、宿主机重启后的人工发布。
