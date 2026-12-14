<!-- @file 租戶管理頁（平台管理員）：新增租戶與第一位管理員、修改名稱、停用租戶與設定權限上限。 -->
<script setup lang="ts">
import { onMounted, ref } from 'vue';
import type { Permission } from '@/shared/api/accessApi';
import AdminShell from '@/app/components/AdminShell.vue';
import { errorMessage } from '@/shared/api/apiClient';
import { can, loadCurrentUser } from '@/shared/session/currentUser';
import FormField from '@/app/components/FormField.vue';
import PermissionPicker from '@/app/components/PermissionPicker.vue';
import { createTenantApi, listTenantPermissionsApi, listTenantsApi, updateTenantApi, type Tenant } from '@/shared/api/tenantsApi';

/** 租戶清單。 */
const tenants = ref<Tenant[]>([]);
/** 租戶可用的權限目錄。 */
const permissions = ref<Permission[]>([]);
/** 新增租戶的表單內容。 */
const draft = ref({ name: '', adminEmail: '', adminDisplayName: '', adminPassword: '' });
/** 編輯中的租戶；limited 代表有設定權限上限。 */
const editing = ref<{ id: number; name: string; isActive: boolean; limited: boolean; ceiling: string[] } | null>(null);
/** 操作失敗時的訊息。 */
const error = ref('');

/** 重新載入租戶與權限目錄。 */
async function reload() {
  try {
    [tenants.value, permissions.value] = await Promise.all([listTenantsApi(), listTenantPermissionsApi()]);
  } catch (reason) {
    error.value = errorMessage({ reason, fallback: '無法取得租戶清單' });
  }
}

/** 新增租戶；成功後清空表單（含密碼）。 */
async function create() {
  error.value = '';
  try {
    await createTenantApi({ ...draft.value, name: draft.value.name.trim(), adminEmail: draft.value.adminEmail.trim() });
    draft.value = { name: '', adminEmail: '', adminDisplayName: '', adminPassword: '' };
    await reload();
  } catch (reason) {
    error.value = errorMessage({ reason, fallback: '新增租戶失敗' });
  } finally {
    draft.value.adminPassword = '';
  }
}

/**
 * 開始編輯租戶。
 * @param tenant 租戶。
 */
function edit(tenant: Tenant) {
  editing.value = { id: tenant.id, name: tenant.name, isActive: tenant.isActive, limited: tenant.permissionCeiling !== null, ceiling: [...(tenant.permissionCeiling ?? [])] };
}

/** 儲存編輯中的租戶。 */
async function save() {
  if (editing.value === null) return;
  error.value = '';
  const { id, name, isActive, limited, ceiling } = editing.value;
  if (!isActive && !window.confirm(`停用「${name}」後，該租戶所有帳號會立即登出且無法登入，確定？`)) return;
  try {
    await updateTenantApi({ id, tenant: { name: name.trim(), isActive, permissionCeiling: limited ? ceiling : null } });
    editing.value = null;
    await reload();
  } catch (reason) {
    error.value = errorMessage({ reason, fallback: '修改租戶失敗' });
  }
}

onMounted(async () => {
  if (can({ user: await loadCurrentUser().catch(() => null), permission: 'tenant.read' })) await reload();
});
</script>

<template>
  <AdminShell title="租戶" permission="tenant.read">
    <p v-if="error" role="alert">{{ error }}</p>
    <form class="tenants-page__form" @submit.prevent="create">
      <FormField label="租戶名稱"><input v-model="draft.name" required maxlength="100" /></FormField>
      <FormField label="管理員電子郵件"><input v-model="draft.adminEmail" type="email" autocomplete="off" required /></FormField>
      <FormField label="管理員名稱"><input v-model="draft.adminDisplayName" required maxlength="100" /></FormField>
      <FormField label="管理員初始密碼"><input v-model="draft.adminPassword" type="password" autocomplete="new-password" required minlength="12" maxlength="128" /></FormField>
      <button type="submit">新增租戶</button>
    </form>
    <ul class="tenants-page__list">
      <li v-for="tenant in tenants" :key="tenant.id">
        <button type="button" @click="edit(tenant)">{{ tenant.name }}</button>
        <small>{{ tenant.isActive ? '啟用' : '停用' }}｜{{ tenant.userCount }} 個帳號｜{{ tenant.permissionCeiling ? `上限 ${tenant.permissionCeiling.length} 項權限` : '權限不限制' }}</small>
      </li>
    </ul>
    <form v-if="editing" class="tenants-page__editor" @submit.prevent="save">
      <FormField label="名稱"><input v-model="editing.name" required maxlength="100" /></FormField>
      <label><input v-model="editing.isActive" type="checkbox" /> 啟用</label>
      <label><input v-model="editing.limited" type="checkbox" /> 限制這個租戶可用的權限</label>
      <PermissionPicker v-if="editing.limited" v-model="editing.ceiling" :permissions="permissions" />
      <div>
        <button type="submit">儲存</button>
        <button type="button" @click="editing = null">取消</button>
      </div>
    </form>
  </AdminShell>
</template>

<style scoped>
.tenants-page__form {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
  gap: 12px;
  align-items: end;
}

.tenants-page__list,
.tenants-page__editor {
  display: grid;
  gap: 8px;
}
</style>
