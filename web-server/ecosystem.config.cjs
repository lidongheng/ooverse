module.exports = {
  apps: [{
    name: 'ooverse-web-server',
    cwd: __dirname,
    script: 'src/server.js',
    args: '--config config/production.js',
    // 宿主机 deploy.sh 用 Node 18 执行 PM2，服务沿用同一解释器。
    interpreter: process.execPath,
    instances: 1,
    exec_mode: 'fork',
    watch: false,
    autorestart: true,
    exp_backoff_restart_delay: 1000,
    max_memory_restart: '512M',
    wait_ready: true,
    listen_timeout: 20000,
    kill_timeout: 15000,
    shutdown_with_message: true,
    // 业务日志由 Log4js 滚动；PM2 仅保留进程状态，启动错误在发布前校验中输出。
    out_file: '/dev/null',
    error_file: '/dev/null',
    env: {
      NODE_ENV: 'production',
      TZ: 'UTC'
    }
  }]
};
