#!/bin/sh
set -e

prepare_installation() {
  cd "$(dirname "$0")"
  NAME='node-v22.23.5-linux-x64'
  # 安装目录带版本号，便于查看和区分多个 Node 版本。
  TARGET='/data01/nodejs/node-v22.23.5'

  if [ "$(id -un)" != 'smartit' ] || [ "$(uname -sm)" != 'Linux x86_64' ]; then
    echo '请在 Linux x64 宿主机上使用 smartit 执行'
    exit 1
  fi

  # sha256sum 会读取清单中的文件名，并检查完整安装包。
  sha256sum -c "$NAME.tar.xz.sha256"

  if [ -x "$TARGET/bin/node" ] && [ "$("$TARGET/bin/node" --version)" = 'v22.23.5' ]; then
    echo 'Node.js v22.23.5 已安装'
    exit 0
  fi
  if [ -d "$TARGET" ]; then
    # 只删除空目录；已有其他版本时 rmdir 会报错并停止。
    rmdir "$TARGET"
  fi
}

install_node() {
  # smartit 需要提前获得 /data01/nodejs 的写权限；脚本不使用 sudo。
  mkdir -p /data01/nodejs
  tar -xJf "$NAME.tar.xz" -C /data01/nodejs
  if [ "$("/data01/nodejs/$NAME/bin/node" --version)" != 'v22.23.5' ]; then
    echo '安装包中的 Node 版本不正确'
    exit 1
  fi
  mv "/data01/nodejs/$NAME" "$TARGET"
  echo "Node.js 已安装：$TARGET/bin/node"
}

main() {
  prepare_installation
  install_node
}

main
