<!-- @file 角色權限頁：列出角色、新增修改角色的權限矩陣、刪除沒有帳號使用的角色。只能勾選自己擁有的權限；系統管理員角色唯讀。 -->
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { deleteRoleApi, listPermissionsApi, listRolesApi, saveRoleApi, type Permission, type Role } from '@/shared/api/accessApi';
import { errorMessage } from '@/shared/api/apiClient';
import type { CurrentUser } from '@/shared/types/authTypes';
import { can, loadCurrentUser } from '@/shared/session/currentUser';
import FormField from '@/app/components/FormField.vue';
import PermissionPicker from '@/app/components/PermissionPicker.vue';
import AdminShell from '@/app/components/AdminShell.vue';

/** 目前登入者。 */
const actor = ref<CurrentUser | null>(null);
/** 角色清單。 */
const roles = ref<Role[]>([]);
/** 權限目錄。 */
const permissions = ref<Permission[]>([]);
/** 編輯中的角色；id 為 null 代表新增，整個值為 null 代表沒有在編輯。 */
const editing = ref<{ id: number | null; name: string; description: string; permissions: string[]; locked: boolean } | null>(null);
/** 操作失敗時的訊息。 */
const error = ref('');

/** 操作者能不能儲存目前編輯中的角色。 */
const canSave = computed(() => editing.value !== null && !editing.value.locked && can({ user: actor.value, permission: editing.value.id === null ? 'role.create' : 'role.update' }));

/** 重新載入角色與權限目錄。 */
async function reload() {
  try {
    [roles.value, permissions.value] = await Promise.all([listRolesApi(), listPermissionsApi()]);
  } catch (reason) {
    error.value = errorMessage({ reason, fallback: '無法取得角色清單' });
  }
}

/**
 * 開始編輯角色；不傳角色代表新增。
 * @param role 角色。
 */
function edit(role?: Role) {
  error.value = '';
  editing.value = role === undefined
    ? { id: null, name: '', description: '', permissions: [], locked: false }
    : { id: role.id, name: role.name, description: role.description ?? '', permissions: [...role.permissions], locked: role.isLocked };
}

/** 儲存編輯中的角色。 */
async function save() {
  if (editing.value === null) return;
  error.value = '';
  try {
    const { id, name, description, permissions: codes } = editing.value;
    await saveRoleApi({ id, role: { name: name.trim(), description: description.trim() || null, permissions: codes } });
    editing.value = null;
    await reload();
  } catch (reason) {
    error.value = errorMessage({ reason, fallback: '儲存角色失敗' });
  }
}

/**
 * 刪除角色；仍有帳號使用時後端會拒絕。
 * @param role 角色。
 */
async function remove(role: Role) {
  if (!window.confirm(`確定刪除角色「${role.name}」？`)) return;
  error.value = '';
  try {
    await deleteRoleApi(role.id);
    await reload();
  } catch (reason) {
    error.value = errorMessage({ reason, fallback: '刪除角色失敗' });
  }
}

onMounted(async () => {
  actor.value = await loadCurrentUser().catch(() => null);
  if (can({ user: actor.value, permission: 'role.read' })) await reload();
});
</script>

<template>
  <AdminShell title="角色權限" permission="role.read">
    <p v-if="error" role="alert">{{ error }}</p>
    <div class="roles-page">
      <section aria-label="角色清單">
        <button v-if="can({ user: actor, permission: 'role.create' })" type="button" @click="edit()">新增角色</button>
        <ul class="roles-page__list">
          <li v-for="role in roles" :key="role.id">
            <button type="button" class="roles-page__item" @click="edit(role)">
              {{ role.name }}<small>（{{ role.userCount }} 人{{ role.isLocked ? '，擁有全部權限' : `，${role.permissions.length} 項權限` }}）</small>
            </button>
            <button v-if="!role.isLocked && can({ user: actor, permission: 'role.delete' })" type="button" @click="remove(role)">刪除</button>
          </li>
        </ul>
      </section>
      <form v-if="editing" class="roles-page__editor" @submit.prevent="save">
        <p v-if="editing.locked">系統管理員角色固定擁有全部權限，不能修改或刪除。</p>
        <FormField label="角色名稱"><input v-model="editing.name" required maxlength="100" :disabled="!canSave" /></FormField>
        <FormField label="說明"><input v-model="editing.description" maxlength="500" :disabled="!canSave" /></FormField>
        <PermissionPicker v-model="editing.permissions" :permissions="permissions" :disabled="!canSave" :selectable="actor?.permissions ?? []" />
        <div class="roles-page__actions">
          <button v-if="canSave" type="submit">儲存</button>
          <button type="button" @click="editing = null">取消</button>
        </div>
      </form>
    </div>
  </AdminShell>
</template>

<style scoped>
.roles-page {
  display: grid;
  grid-template-columns: minmax(220px, 1fr) 3fr;
  gap: 16px;
  align-items: start;
}

.roles-page__list {
  display: grid;
  gap: 4px;
  padding: 0;
  list-style: none;
}

.roles-page__item {
  text-align: left;
}

.roles-page__editor {
  display: grid;
  gap: 12px;
}

.roles-page__actions {
  display: flex;
  gap: 8px;
}
</style>
