import path from 'node:path';
import { projects, settings } from './projects.js';

// 部署脚本必须传入绝对目录，禁止随工作目录改变静态资源和日志的位置。
for (const name of ['WEB_SERVER_ASSET_ROOT', 'WEB_SERVER_LOG_DIRECTORY']) {
  if (!process.env[name] || !path.isAbsolute(process.env[name])) {
    throw new Error(`${name} must be an absolute path`);
  }
}

export default {
  ...settings,
  logDirectory: process.env.WEB_SERVER_LOG_DIRECTORY,
  projects: projects.map((project) => ({
    ...project,
    prefix: `/ooverse/${project.name}/`,
    directory: path.join(process.env.WEB_SERVER_ASSET_ROOT, project.name)
  }))
};
