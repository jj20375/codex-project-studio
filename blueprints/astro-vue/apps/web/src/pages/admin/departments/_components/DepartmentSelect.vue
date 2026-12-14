<!-- @file 以樹狀縮排選擇部門的下拉選單；上層部門與帳號所屬部門共用。 -->
<script setup lang="ts">
import { computed } from 'vue';
import { toTree, type Department } from '@/shared/api/departmentsApi';

const props = defineProps<{
  /** 可選的部門。 */
  departments: Department[];
  /** 沒有選擇時顯示的文字。 */
  emptyLabel: string;
  /** 不能選的部門（例如自己與下層，避免形成循環）。 */
  exclude?: readonly number[];
  /** 唯讀。 */
  disabled?: boolean;
}>();

/** 選取的部門；null 代表沒有。 */
const model = defineModel<number | null>({ required: true });

/** 依樹狀順序排列的選項。 */
const options = computed(() => toTree(props.departments));
</script>

<template>
  <select v-model="model" :disabled="disabled">
    <option :value="null">{{ emptyLabel }}</option>
    <option
      v-for="node in options"
      :key="node.department.id"
      :value="node.department.id"
      :disabled="exclude?.includes(node.department.id) || !node.department.isActive"
    >{{ '　'.repeat(node.depth) }}{{ node.department.name }}</option>
  </select>
</template>
