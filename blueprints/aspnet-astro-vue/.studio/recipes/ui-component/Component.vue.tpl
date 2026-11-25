<!-- @file {{name.pascal}}：頁面專用的區塊元件；外框沿用 BaseCard，頁面只傳入標題與內容。 -->
<script setup lang="ts">
import BaseCard from './ui/BaseCard.vue';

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
