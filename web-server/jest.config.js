// 与服务进程一致，按 UTC 日期验证日志滚动，避免本机时区影响跨日测试。
process.env.TZ = 'UTC';

export default {
  testEnvironment: 'node',
  transform: {},
  roots: ['<rootDir>/test'],
  testMatch: ['<rootDir>/test/**/*.test.js'],
  testTimeout: 15000
};
