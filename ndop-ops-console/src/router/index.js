import { createRouter, createWebHashHistory } from 'vue-router';
import NetworkResource from '../views/NetworkResource.vue';

// Hash 路由不依赖服务器提供 SPA 页面兜底。
export default createRouter({
  history: createWebHashHistory(),
  routes: [{ path: '/', component: NetworkResource }]
});
