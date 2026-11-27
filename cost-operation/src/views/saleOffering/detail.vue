<template>
  <section class="sale-offering-detail">
    <el-button @click="returnToMap">返回地图</el-button>
    <h1>Offer 详情</h1>
    <el-empty description="详情内容待接入" />
  </section>
</template>

<script setup>
import { useSaleOfferingNavigation } from './useSaleOfferingNavigation';

const { returnToMap } = useSaleOfferingNavigation();
</script>

<style scoped lang="less">
.sale-offering-detail {
  padding: 24px;
  border-radius: 8px;
  background: #fff;
}
</style>
