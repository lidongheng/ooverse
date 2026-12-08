import { fileURLToPath } from 'node:url';
import { projects, settings } from './projects.js';

export default {
  ...settings,
  // 生产与 UAT 的实际网关前缀；根挂载用于网关转发时移除前缀的情况。
  mountPaths: ['/esee-page', '/esee-pageC', '/'],
  // 统一发布的静态产物位于 ooverse 同级，发布脚本负责检查其入口。
  externalStatic: [{
    prefix: '/network_resource/',
    // 与 ooverse 同级：UAT 随部署位置使用 htmlC/esee-pageC，其他环境使用 html/esee-page。
    directory: fileURLToPath(new URL('../../../network_resource/', import.meta.url))
  }],
  // 宿主机固定解压到 部署根目录/ooverse，日志保存在部署根目录中。
  logDirectory: fileURLToPath(new URL('../../../logs/', import.meta.url)),
  projects: projects.map((project) => ({
    ...project,
    prefix: `/ooverse/${project.name}/${project.name}/`,
    directory: fileURLToPath(new URL(`../../${project.name}/${project.name}/`, import.meta.url))
  }))
};
