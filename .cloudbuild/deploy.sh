#!/bin/sh
set -e

# 调用示例：sh deploy.sh /upload/ooverse.zip /var/www/html/esee-page
# deploy.sh 后面的两个路径就是传给脚本的两个参数：
#   $1：第一个参数，即 /upload/ooverse.zip。
#   $2：第二个参数，即 /var/www/html/esee-page。
#   $#：参数的数量，这个例子中是 2；不包含 sh 和 deploy.sh。
# 函数内的 $1、$2、$# 对应传给函数的参数，main 会把脚本参数原样传进来。
prepare_deployment() {
  # [ ... ] 用来判断条件；-ne 表示数字“不等于”。
  # 参数数量不是 2 时，打印用法，并用 exit 1 结束整个脚本，表示执行失败。
  if [ "$#" -ne 2 ]; then
    echo '用法：sh deploy.sh /上传目录/ooverse.zip /部署根目录'
    exit 1
  fi
  # $(命令) 表示执行命令并取它的输出；realpath 将路径转换为绝对路径。
  # 比如 $1 是 ./ooverse.zip，ZIP 就保存它对应的完整路径。
  # "$1" 的双引号用来保证路径含空格时，仍然作为一个完整参数传给 realpath。
  ZIP="$(realpath "$1")"
  # ROOT 是这里自定义的变量名，表示部署根目录，不是 Linux 的 root 用户。
  # ROOT="$2" 把第二个参数的值保存到 ROOT，变量赋值时等号两边不能加空格。
  # 按上面的调用示例，ROOT 的值是 /var/www/html/esee-page。
  # 后面 "$ROOT/ooverse" 就表示 /var/www/html/esee-page/ooverse。
  ROOT="$2"
  # NODE 保存固定的 Node 可执行文件路径；读取变量时写 $NODE。
  NODE='/data01/nodejs/node-v22.23.5/bin/node'

  # 后面会替换 ROOT/ooverse，所以这里要求明确的绝对路径。
  # case 按顺序匹配 ROOT，命中一项就执行这一项；;; 表示这一项结束。
  # /|'')：匹配根目录 / 或空字符串，其中 | 表示“或者”。
  # /*)：匹配以 / 开头的路径，* 表示任意内容，例如 /var/www/html/esee-page。
  # *)：匹配其余情况，比如 ./page；这类相对路径不允许作为部署根目录。
  case "$ROOT" in
    /|'') echo '部署根目录不能是 / 或空值'; exit 1 ;;
    /*) ;;
    *) echo '部署根目录必须是绝对路径'; exit 1 ;;
  esac
  # id -un 输出当前用户名；"$NODE" --version 输出 Node 版本。
  # != 表示字符串“不等于”，|| 表示“或者”：任意一个条件不满足就报错退出。
  if [ "$(id -un)" != 'smartit' ] || [ "$("$NODE" --version)" != 'v22.23.5' ]; then
    echo '请使用 smartit，并先在 /data01/nodejs/node-v22.23.5 安装 Node.js v22.23.5'
    exit 1
  fi

  # mkdir -p 创建目录（含缺失的父目录），目录已经存在时也可以继续。
  mkdir -p "$ROOT"
  # 统一路径写法，例如去掉路径中的 /../，再保存回 ROOT。
  ROOT="$(realpath "$ROOT")"
  # 部署锁和守护锁分开，避免同时执行两次发布。
  # exec 8> 打开锁文件，将它关联到当前 Shell 的文件描述符 8。
  # 8 是这里选用的文件句柄编号，不是进程号，也不是重试次数。
  exec 8> "$ROOT/.deploy.lock"
  # flock -n 8 尝试加锁；-n 表示不等待，其他部署持有锁时立即失败。
  # 文件开头的 set -e 会让脚本在命令失败时停止；Shell 退出后锁自动释放。
  flock -n 8
}

unpack_package() {
  echo '1. 解压并校验新包，此时旧服务仍在运行'
  rm -rf "$ROOT/.incoming"
  mkdir -p "$ROOT/.incoming"
  unzip -q "$ZIP" -d "$ROOT/.incoming"
  # 校验包内模板入口，缺失时不能停止仍在运行的旧服务。
  if [ ! -d "$ROOT/.incoming/ooverse" ] || [ ! -f "$ROOT/.incoming/ooverse/ndop-ops-console/ndop-ops-console/index.html" ]; then
    echo '发布包必须包含 ooverse/ndop-ops-console/ndop-ops-console/index.html'
    exit 1
  fi
  "$NODE" "$ROOT/.incoming/ooverse/web-server/src/server.js" \
    --config "$ROOT/.incoming/ooverse/web-server/config/production.js" --check
}

stop_old_service() {
  echo '2. 停止旧服务'
  if [ -f "$ROOT/supervisor/service.sh" ]; then
    sh "$ROOT/supervisor/service.sh" stop "$ROOT"
  fi
}

replace_package() {
  echo '3. 替换应用，日志和运行目录不删除'
  rm -rf "$ROOT/ooverse"
  mv "$ROOT/.incoming/ooverse" "$ROOT/ooverse"
  # 包内与其他项目同层，部署时移到原有 network_resource 目录并清除旧资源。
  rm -rf "$ROOT/network_resource"
  mv "$ROOT/ooverse/ndop-ops-console/ndop-ops-console" "$ROOT/network_resource"
  rmdir "$ROOT/ooverse/ndop-ops-console"
  rmdir "$ROOT/.incoming"
  mkdir -p "$ROOT/supervisor"
  cp "$ROOT/ooverse/service.sh" "$ROOT/supervisor/service.sh"
}

start_new_service() {
  echo '4. 启动服务并等待就绪'
  # 不让后台守护进程继承部署锁。
  sh "$ROOT/supervisor/service.sh" start "$ROOT" 8>&-
  echo "部署完成：$ROOT/ooverse 和 $ROOT/network_resource，端口 8165"
}

# 发布顺序集中在这里，按函数名即可看懂每一步。
main() {
  # "$@" 传递 main 收到的全部参数值，不需要填写 ZIP、ROOT 这些变量名。
  # 按文件开头的例子，这一行相当于：
  # prepare_deployment '/upload/ooverse.zip' '/var/www/html/esee-page'
  # prepare_deployment 内部再用 $1、$2 接收，并保存到 ZIP、ROOT 变量。
  # 如果调用前已经有这两个变量，也可以写 prepare_deployment "$ZIP" "$ROOT"。
  # 双引号必须保留，保证每个路径（包括带空格的路径）作为一个完整参数传入。
  prepare_deployment "$@"
  unpack_package
  stop_old_service
  replace_package
  start_new_service
}

# "$@" 在这里表示脚本从命令行收到的全部参数值。
# 比如执行 sh deploy.sh /upload/ooverse.zip /var/www/html/esee-page，
# 下面这一行相当于 main '/upload/ooverse.zip' '/var/www/html/esee-page'。
# 参数依次传递：命令行 → main → prepare_deployment → ZIP、ROOT 变量。
main "$@"
