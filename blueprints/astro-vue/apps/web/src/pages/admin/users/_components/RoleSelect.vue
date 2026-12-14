<!-- @file 選擇角色的下拉選單；新增帳號與調整授權共用。 -->
<script setup lang="ts">
import type { Role } from '@/shared/api/accessApi';

defineProps<{
  /** 可選的角色。 */
  roles: Role[];
  /** 唯讀。 */
  disabled?: boolean;
}>();

/** 選取的角色；null 代表不指派。 */
const model = defineModel<number | null>({ required: true });
</script>

<template>
  <select v-model="model" :disabled="disabled">
    <option :value="null">（不指派角色）</option>
    <option v-for="role in roles" :key="role.id" :value="role.id">{{ role.name }}</option>
  </select>
</template>
