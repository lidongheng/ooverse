<script setup>
import { useNetworkResource } from '../composables/useNetworkResource';

const { projectName, status } = useNetworkResource();
</script>

<template>
  <main class="network-resource">
    <h1>{{ projectName }}</h1>
    <p role="status">{{ status }}</p>
  </main>
</template>

<style scoped lang="less">
.network-resource {
  padding: 32px;
  color: #243247;
  font-family: sans-serif;

  h1 {
    margin: 0 0 16px;
  }
}
</style>
