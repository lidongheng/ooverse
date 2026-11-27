import { onMounted, onScopeDispose, ref } from 'vue';
import {
  canEnterRolePage,
  changeSelectedRole,
  ROLE_PERMISSION_STATUS,
} from '@/config/role';

const OFFERING_ROLE = 'ROLE_FRONT_SALES';

export function useSaleOfferingAccess() {
  const initializing = ref(true);
  const accessReady = ref(false);
  let disposed = false;
  let pending = false;

  const initializeAccess = async () => {
    if (pending) {
      return;
    }

    pending = true;
    initializing.value = true;
    accessReady.value = false;

    try {
      // 账号需提前配置角色 2 及所需数据权限；此入口不提供角色选择或权限申请。
      // 复用角色模块清理上一角色权限，并使旧角色的异步响应失效。
      const status = await changeSelectedRole(OFFERING_ROLE);

      if (!disposed) {
        accessReady.value = status === ROLE_PERMISSION_STATUS.AUTHORIZED
          && canEnterRolePage(OFFERING_ROLE);
      }
    } catch {
      if (!disposed) {
        accessReady.value = false;
      }
    } finally {
      pending = false;

      if (!disposed) {
        initializing.value = false;
      }
    }
  };

  onMounted(initializeAccess);
  onScopeDispose(() => {
    disposed = true;
  });

  return { initializing, accessReady, initializeAccess };
}
