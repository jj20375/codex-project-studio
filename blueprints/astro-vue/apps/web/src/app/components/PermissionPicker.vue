<!-- @file 依資源分組勾選權限；角色權限與租戶權限上限共用。可勾選的範圍由呼叫端決定（例如只能給自己擁有的權限），後端仍會再檢查。 -->
<script setup lang="ts">
import { computed } from 'vue';
import type { Permission } from '@/shared/api/accessApi';

const props = defineProps<{
  /** 權限目錄。 */
  permissions: Permission[];
  /** 整組唯讀（例如系統管理員角色）。 */
  disabled?: boolean;
  /** 可勾選的權限代號；未提供代表全部可勾選，不在其中的仍顯示但不能變更。 */
  selectable?: readonly string[];
}>();

/** 已勾選的權限代號。 */
const model = defineModel<string[]>({ required: true });

/** 依資源分組，保持權限目錄的順序。 */
const groups = computed(() => {
  const map = new Map<string, { name: string; items: Permission[] }>();
  for (const permission of props.permissions) {
    const group = map.get(permission.resource) ?? { name: permission.resourceName, items: [] };
    group.items.push(permission);
    map.set(permission.resource, group);
  }
  return [...map.values()];
});

/**
 * 這個權限能不能變更。
 * @param code 權限代號。
 * @returns 可變更時為 true。
 */
function editable(code: string): boolean {
  return !props.disabled && (props.selectable === undefined || props.selectable.includes(code));
}

/**
 * 勾選或取消一個權限。
 * @param input 權限代號與是否勾選。
 */
function toggle({ code, checked }: { code: string; checked: boolean }) {
  model.value = checked ? [...new Set([...model.value, code])].sort() : model.value.filter(item => item !== code);
}
</script>

<template>
  <div class="permission-picker">
    <fieldset v-for="group in groups" :key="group.name" class="permission-picker__group">
      <legend>{{ group.name }}</legend>
      <label v-for="permission in group.items" :key="permission.code" :title="permission.code">
        <input
          type="checkbox"
          :checked="model.includes(permission.code)"
          :disabled="!editable(permission.code)"
          @change="toggle({ code: permission.code, checked: ($event.target as HTMLInputElement).checked })"
        />
        {{ permission.actionName }}
      </label>
    </fieldset>
  </div>
</template>

<style scoped>
.permission-picker {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
  gap: 8px;
}

.permission-picker__group {
  display: grid;
  gap: 4px;
  border: 1px solid #d0d7de;
  border-radius: 6px;
}
</style>
