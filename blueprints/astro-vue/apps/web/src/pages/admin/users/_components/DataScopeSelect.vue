<!-- @file 選擇資料範圍的下拉選單；超過操作者自己範圍的選項不能選（後端也會拒絕）。 -->
<script setup lang="ts">
import { dataScopes, type DataScope } from '@/shared/types/authTypes';

const props = defineProps<{
  /** 操作者自己的資料範圍，作為可選的上限。 */
  max: DataScope;
  /** 唯讀。 */
  disabled?: boolean;
}>();

/** 選取的資料範圍。 */
const model = defineModel<DataScope>({ required: true });

/** 由小到大的資料範圍代碼。 */
const order = Object.keys(dataScopes) as DataScope[];

/**
 * 這個範圍是否超過操作者自己的範圍。
 * @param scope 資料範圍。
 * @returns 超過時為 true。
 */
function aboveMax(scope: DataScope): boolean {
  return order.indexOf(scope) > order.indexOf(props.max);
}
</script>

<template>
  <select v-model="model" :disabled="disabled">
    <option v-for="scope in order" :key="scope" :value="scope" :disabled="aboveMax(scope)">{{ dataScopes[scope] }}</option>
  </select>
</template>
