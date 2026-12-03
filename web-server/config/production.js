import { fileURLToPath } from 'node:url';
import { projects, settings } from './projects.js';

export default {
  ...settings,
  // 生产与 UAT 的实际网关前缀；根挂载用于网关转发时移除前缀的情况。
  mountPaths: ['/esee-page', '/esee-pageC', '/'],
  // 外部项目自行发布；这里只映射请求，不参与入口文件检查。
  externalStatic: [{
    prefix: '/network-resource/',
    directory: '/data01/esee/nginx/html/esee-page/network-resource'
  }],
  // 宿主机固定解压到 部署根目录/ooverse，日志保存在部署根目录中。
  logDirectory: fileURLToPath(new URL('../../../logs/', import.meta.url)),
  projects: projects.map((project) => ({
    ...project,
    prefix: `/ooverse/${project.name}/${project.name}/`,
    directory: fileURLToPath(new URL(`../../${project.name}/${project.name}/`, import.meta.url))
  }))
};
