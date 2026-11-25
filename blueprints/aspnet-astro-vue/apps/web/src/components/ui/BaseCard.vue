<!-- @file 共用卡片外框：標題與內容區的樣式只在這裡定義，各頁以 slot 傳入內容。 -->
<script setup lang="ts">
defineProps<{
  /** 卡片標題。 */
  title: string;
}>();
</script>

<template>
  <section class="base-card">
    <h2 class="base-card__title">{{ title }}</h2>
    <div class="base-card__body">
      <slot />
    </div>
  </section>
</template>

<style scoped>
.base-card {
  border: 1px solid #d0d7de;
  border-radius: 8px;
  padding: 16px;
  max-width: 480px;
}

.base-card__title {
  margin: 0 0 8px;
  font-size: 1.125rem;
}
</style>
