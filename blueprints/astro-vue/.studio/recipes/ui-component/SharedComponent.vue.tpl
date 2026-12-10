<!-- @file {{name.pascal}}：跨頁共用的區塊元件；外框沿用 BaseCard，修改前先搜尋所有使用處。 -->
<script setup lang="ts">
import BaseCard from './BaseCard.vue';

defineProps<{
  /** 區塊標題，由使用頁面提供。 */
  title: string;
}>();
</script>

<template>
  <BaseCard :title="title">
    <slot />
  </BaseCard>
</template>
