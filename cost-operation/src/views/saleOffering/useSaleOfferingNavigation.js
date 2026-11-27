import { useRoute, useRouter } from 'vue-router';

export function useSaleOfferingNavigation() {
  const route = useRoute();
  const router = useRouter();

  // 两页互跳保留当前 query，详情直达和登录回跳的上下文不被清空。
  const openDetail = () => {
    return router.push({ name: 'saleOfferingDetail', query: { ...route.query } });
  };

  const returnToMap = () => {
    return router.push({ name: 'saleOffering', query: { ...route.query } });
  };

  return { openDetail, returnToMap };
}
