import { readonly, ref } from 'vue';

export function useNetworkResource() {
  const projectName = ref('network_resource');
  const status = ref('模板运行正常');

  return {
    projectName: readonly(projectName),
    status: readonly(status)
  };
}
