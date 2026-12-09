# ndop-ops-console

Vue 3.5.11、Vue CLI 5.0.8（Webpack 5）模板，用于接入 ooverse 统一构建发布；暂不包含原项目业务。

```sh
npm install --prefix ndop-ops-console --include=dev --package-lock=false --no-save
npm --prefix ndop-ops-console run serve
npm --prefix ndop-ops-console run build:sit
npm --prefix ndop-ops-console run build:uat
npm --prefix ndop-ops-console run build
```

源码文件夹为 `ndop-ops-console/`，服务器部署目录仍为 `network_resource/`。构建目录为 `dist/network_resource/`，生产静态资源使用相对地址，路由使用 hash。各构建环境明确设置 NODE_ENV=production。

本地 Express 访问 `/network_resource/`，读取该构建目录；Vue CLI 开发服务器通过 serve 命令输出的地址访问。

Linux 统一构建入口为 `.cloudbuild/build.sh`。ZIP 内静态文件放在 `ooverse/ndop-ops-console/ndop-ops-console/`，与其他三个前端一起打进 `ooverse/`。部署脚本将该目录移到 `$ROOT/network_resource/`，服务器目录保持不变。普通环境 URL 为 `/esee-page/network_resource/`，UAT 为 `/esee-pageC/network_resource/`。

首次迁移需备份服务器原目录，并使用新发布包内的部署脚本。模板发布会替换目标目录内容，不代表原业务已经迁移。

回归命令（仓库根目录执行）：

```sh
npm --prefix web-server test
node --test .cloudbuild/test/deploy.test.cjs
node --test .cloudbuild/test/package.test.cjs
node --test .cloudbuild/test/static-build.test.mjs
```

部署测试使用临时 ZIP 和模拟的 Node 校验、服务管理脚本，执行真实发布函数；不代替 Linux smartit 权限、flock 守护及服务器上线验证。静态构建测试需要先完成模板构建。
