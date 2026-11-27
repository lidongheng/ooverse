<template>
  <section class="sale-offering-page">
    <h1>Offer 地图</h1>
    <el-empty description="地图内容待接入" />
    <el-button type="primary" @click="openDetail">查看详情</el-button>
  </section>
</template>

<script setup>
import { useSaleOfferingNavigation } from './useSaleOfferingNavigation';

const { openDetail } = useSaleOfferingNavigation();
</script>

<style scoped lang="less">
.sale-offering-page {
  padding: 24px;
  border-radius: 8px;
  background: #fff;
}
</style>
