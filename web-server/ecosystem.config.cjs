const path = require('node:path');

for (const name of ['WEB_SERVER_RELEASE', 'WEB_SERVER_NODE', 'WEB_SERVER_LOG_DIRECTORY', 'PM2_HOME']) {
  if (!process.env[name] || !path.isAbsolute(process.env[name])) {
    throw new Error(`${name} must be an absolute path`);
  }
}

module.exports = {
  apps: [{
    name: 'ooverse-web-server',
    cwd: process.env.WEB_SERVER_RELEASE,
    script: 'src/server.js',
    args: '--config config/production.js',
    interpreter: process.env.WEB_SERVER_NODE,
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
      TZ: 'UTC',
      WEB_SERVER_ASSET_ROOT: path.join(process.env.WEB_SERVER_RELEASE, 'assets'),
      WEB_SERVER_LOG_DIRECTORY: process.env.WEB_SERVER_LOG_DIRECTORY
    }
  }]
};
