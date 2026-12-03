#!/bin/sh
set -e

initialize_service() {
  # start/stop/restart/status 给人使用，daemon 是后台守护入口。
  if [ "$#" -ne 2 ] || [ "$(id -un)" != 'smartit' ]; then
    echo '用法：以 smartit 执行 sh service.sh start|stop|restart|status /部署根目录'
    exit 1
  fi
  ACTION="$1"
  ROOT="$(realpath "$2")"
  SCRIPT="$ROOT/supervisor/service.sh"
  NODE='/data01/nodejs/node-v22.23.5/bin/node'
  SERVER="$ROOT/ooverse/web-server/src/server.js"
  CONFIG="$ROOT/ooverse/web-server/config/production.js"
  RUN="$ROOT/run"
  LOG="$ROOT/supervisor/service-control.log"
  SUPERVISOR_PID="$RUN/supervisor.pid"
  NODE_PID="$RUN/node.pid"

  mkdir -p "$RUN" "$ROOT/supervisor"
}

# PID 可能被复用，所以同时记录启动时间，停止前再核对命令和用户。
save_pid() {
  START_TIME="$(sed 's/.*) //' "/proc/$2/stat" | awk '{ print $20 }')"
  [ -n "$START_TIME" ] || return 1
  echo "$2 $START_TIME" > "$1"
}

same_process() {
  [ -f "$1" ] || return 1
  read -r PID START_TIME < "$1"
  [ -r "/proc/$PID/stat" ] || return 1
  [ "$(ps -o user= -p "$PID" | tr -d ' ')" = 'smartit' ] || return 1
  [ "$(sed 's/.*) //' "/proc/$PID/stat" | awk '{ print $20 }')" = "$START_TIME" ] || return 1
  tr '\000' ' ' < "/proc/$PID/cmdline" | grep -F -- "$2" > /dev/null
}

stop_node() {
  if same_process "$NODE_PID" "$NODE $SERVER --config $CONFIG"; then
    read -r CHILD START_TIME < "$NODE_PID"
    kill -TERM "$CHILD"
    # 给 Express 10 秒关闭连接并写完日志。
    for SECOND in 1 2 3 4 5 6 7 8 9 10; do
      same_process "$NODE_PID" "$NODE $SERVER --config $CONFIG" || break
      sleep 1
    done
    if same_process "$NODE_PID" "$NODE $SERVER --config $CONFIG"; then
      kill -KILL "$CHILD"
    fi
  fi
}

stop_service() {
  if same_process "$SUPERVISOR_PID" "$SCRIPT daemon $ROOT"; then
    read -r SUPERVISOR START_TIME < "$SUPERVISOR_PID"
    # 先停守护进程，让它结束 Node，避免 Node 被再次拉起。
    kill -TERM "$SUPERVISOR"
    for SECOND in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do
      same_process "$SUPERVISOR_PID" "$SCRIPT daemon $ROOT" || break
      sleep 1
    done
    if same_process "$SUPERVISOR_PID" "$SCRIPT daemon $ROOT"; then
      kill -KILL "$SUPERVISOR"
    fi
  fi
  stop_node
  rm -f "$SUPERVISOR_PID" "$NODE_PID"
  echo '服务已停止'
}

start_service() {
  if same_process "$SUPERVISOR_PID" "$SCRIPT daemon $ROOT"; then
    echo '守护进程已在运行，请用 status 查看或 restart 重启'
    return 1
  fi
  if same_process "$NODE_PID" "$NODE $SERVER --config $CONFIG"; then
    echo '发现遗留 Node 进程，请先执行 stop'
    return 1
  fi
  if [ "$("$NODE" --version)" != 'v22.23.5' ]; then
    echo '需要 /data01/nodejs/node-v22.23.5/bin/node v22.23.5'
    return 1
  fi
  nohup sh "$SCRIPT" daemon "$ROOT" >> "$LOG" 2>&1 < /dev/null &
  # 后台命令返回不代表 Express 已经可用，最多检查 20 次。
  for SECOND in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do
    sleep 1
    if same_process "$SUPERVISOR_PID" "$SCRIPT daemon $ROOT" &&
      same_process "$NODE_PID" "$NODE $SERVER --config $CONFIG" &&
      curl -fsS --max-time 1 http://127.0.0.1:8165/readyz > /dev/null 2>&1; then
      echo '服务已就绪，端口 8165'
      return 0
    fi
  done
  echo "启动未就绪，请查看 $LOG；守护进程会继续重试"
  return 1
}

daemon() {
  # 只有守护进程持有锁；Node 启动时用 9>&- 关闭继承的锁。
  exec 9> "$RUN/supervisor.lock"
  flock -n 9 || exit 1
  save_pid "$SUPERVISOR_PID" "$$"
  trap 'stop_node; rm -f "$SUPERVISOR_PID" "$NODE_PID"; exit 0' TERM INT
  DELAY=1

  while true; do
    STARTED="$(date +%s)"
    echo "$(date) 启动 Node"
    NODE_ENV=production TZ=UTC "$NODE" "$SERVER" --config "$CONFIG" >> "$LOG" 2>&1 9>&- &
    CHILD=$!
    save_pid "$NODE_PID" "$CHILD" || true

    # CHILD 是刚启动的子进程；发停止信号时仍通过 stop_node 核对身份。
    while kill -0 "$CHILD" 2>/dev/null; do
      sleep 5
      RSS="$(ps -o rss= -p "$CHILD" | tr -d ' ')"
      if [ -n "$RSS" ] && [ "$RSS" -gt 524288 ]; then
        echo 'Node 内存超过 512 MiB，重启'
        stop_node
      fi
      # 简单轮换诊断文件，保留当前文件和一个备份。
      if [ "$(wc -c < "$LOG")" -gt 5242880 ]; then
        cp "$LOG" "$LOG.1"
        : > "$LOG"
      fi
    done
    # 非零退出是守护进程要处理的正常情况，继续下一轮重启。
    wait "$CHILD" || true
    rm -f "$NODE_PID"

    if [ $(( $(date +%s) - STARTED )) -ge 60 ]; then
      DELAY=1
    fi
    echo "$(date) Node 已退出，$DELAY 秒后重启"
    # 每次只睡 1 秒，停止信号不用等完整的 30 秒退避结束。
    for SECOND in $(seq 1 "$DELAY"); do
      sleep 1
    done
    DELAY=$((DELAY * 2))
    if [ "$DELAY" -gt 30 ]; then
      DELAY=30
    fi
  done
}

status_service() {
  if same_process "$SUPERVISOR_PID" "$SCRIPT daemon $ROOT" &&
    same_process "$NODE_PID" "$NODE $SERVER --config $CONFIG"; then
    curl -fsS --max-time 2 http://127.0.0.1:8165/readyz
    echo
  else
    echo '服务未运行'
    exit 1
  fi
}

main() {
  initialize_service "$@"
  case "$ACTION" in
    start) start_service ;;
    stop) stop_service ;;
    restart) stop_service; start_service ;;
    status) status_service ;;
    daemon) daemon ;;
    *) echo '支持的命令：start、stop、restart、status'; exit 1 ;;
  esac
}

main "$@"
