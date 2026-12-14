<!-- @file {{name.pascal}}：介面元件（位置：{{param.dir}}）；外框沿用 BaseCard，頁面只傳入標題與內容；放在 app/components 時修改前先搜尋所有使用處。 -->
<script setup lang="ts">
import BaseCard from '@/app/components/BaseCard.vue';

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
