<!-- @file 表單欄位外框：標籤文字與輸入元件的排列只在這裡定義，輸入元件以 slot 傳入。 -->
<script setup lang="ts">
defineProps<{
  /** 欄位標籤。 */
  label: string;
}>();
</script>

<template>
  <label class="form-field">
    <span class="form-field__label">{{ label }}</span>
    <slot />
  </label>
</template>

<style scoped>
.form-field {
  display: grid;
  gap: 4px;
}

.form-field__label {
  font-size: 0.875rem;
  color: #57606a;
}
</style>
