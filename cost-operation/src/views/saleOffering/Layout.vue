<template>
  <div class="sale-offering-layout">
    <header class="sale-offering-header">
      <span>Offer 地图</span>
    </header>
    <main class="sale-offering-body">
      <div v-if="initializing" class="sale-offering-state" role="status" aria-live="polite">
        正在初始化，请稍候…
      </div>
      <router-view v-else-if="accessReady" />
      <div v-else class="sale-offering-state" role="alert">
        <p>页面初始化失败，请重试。</p>
        <el-button type="primary" @click="initializeAccess">重试</el-button>
      </div>
    </main>
  </div>
</template>

<script setup>
import { useSaleOfferingAccess } from './useSaleOfferingAccess';

const { initializing, accessReady, initializeAccess } = useSaleOfferingAccess();
</script>

<style scoped lang="less">
.sale-offering-layout {
  min-height: 100vh;
  background: #eef1fa;
  color: #303133;
}

.sale-offering-header {
  height: 64px;
  padding: 0 24px;
  display: flex;
  align-items: center;
  background: #fff;
  font-size: 20px;
  font-weight: 600;
}

.sale-offering-body {
  max-width: 1920px;
  margin: 0 auto;
  padding: 24px;
  box-sizing: border-box;
}

.sale-offering-state {
  padding: 64px 24px;
  text-align: center;
}
</style>
