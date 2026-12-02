import { fileURLToPath } from 'node:url';
import { projects, settings } from './projects.js';

export default {
  ...settings,
  // 同时支持网关保留 /pathA 和转发时移除 /pathA 的两种方式。
  mountPaths: ['/pathA', '/'],
  // 宿主机固定解压到 部署根目录/ooverse，日志保存在部署根目录中。
  logDirectory: fileURLToPath(new URL('../../../logs/', import.meta.url)),
  projects: projects.map((project) => ({
    ...project,
    prefix: `/ooverse/${project.name}/${project.name}/`,
    directory: fileURLToPath(new URL(`../../${project.name}/${project.name}/`, import.meta.url))
  }))
};
