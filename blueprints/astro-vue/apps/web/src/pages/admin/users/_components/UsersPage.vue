<!-- @file 帳號管理頁：以共用表格列出帳號（搜尋、排序、分頁由後端處理）、新增帳號、啟用停用，並開啟授權面板調整角色、資料範圍與個人授權。 -->
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import AdminShell from '@/app/components/AdminShell.vue';
import DataTable from '@/app/components/DataTable.vue';
import FormField from '@/app/components/FormField.vue';
import { listRolesApi, type Role } from '@/shared/api/accessApi';
import { errorMessage } from '@/shared/api/apiClient';
import { createUserApi, listUsersApi, setUserActiveApi, type UserSummary } from '@/shared/api/usersApi';
import { can, loadCurrentUser } from '@/shared/session/currentUser';
import { dataColumns, initialListQuery, type ListQuery, type PagedResult } from '@/shared/table/dataTable';
import { dataScopes, type CurrentUser, type DataScope } from '@/shared/types/authTypes';
import DataScopeSelect from './DataScopeSelect.vue';
import RoleSelect from './RoleSelect.vue';
import UserAccessPanel from './UserAccessPanel.vue';

/** 目前登入者，用來決定可用的操作。 */
const actor = ref<CurrentUser | null>(null);
/** 目前顯示的這一頁帳號與總筆數。 */
const page = ref<PagedResult<UserSummary>>({ total: 0, page: 1, pageSize: 20, items: [] });
/** 列表條件（關鍵字、頁碼、排序），改變時重新向後端查詢。 */
const query = ref<ListQuery>(initialListQuery());
/** 查詢中，表格顯示載入狀態。 */
const loading = ref(false);
/** 建立帳號列欄位的工具。 */
const column = dataColumns<UserSummary>();
/** 表格欄位；欄位 id 即後端的排序代號，可排序的欄位與後端一致。 */
const columns = [
  column.accessor('displayName', { id: 'display_name', header: '名稱', enableSorting: true }),
  column.accessor('email', { id: 'email', header: '電子郵件', enableSorting: true }),
  column.accessor('roleName', { id: 'role', header: '角色', cell: info => info.getValue() ?? '—' }),
  column.accessor('dataScope', { id: 'data_scope', header: '資料範圍', cell: info => dataScopes[info.getValue()] }),
  column.accessor('isActive', { id: 'is_active', header: '狀態', cell: info => (info.getValue() ? '啟用' : '停用') }),
  column.display({ id: 'actions', header: '操作' }),
];
/** 角色清單；沒有 role.read 權限時為空。 */
const roles = ref<Role[]>([]);
/** 操作失敗時的訊息。 */
const error = ref('');
/** 新增帳號的表單內容。 */
const draft = ref({ email: '', displayName: '', password: '', roleId: null as number | null, dataScope: 'own' as DataScope });
/** 送出中，避免重複送出。 */
const saving = ref(false);
/** 開啟授權面板的帳號。 */
const selectedId = ref<number | null>(null);

/** 能不能新增帳號。 */
const canCreate = computed(() => can({ user: actor.value, permission: 'user.create' }));
/** 能不能啟用停用帳號。 */
const canUpdate = computed(() => can({ user: actor.value, permission: 'user.update' }));

/** 依目前條件重新查詢帳號。 */
async function loadUsers() {
  loading.value = true;
  try {
    page.value = await listUsersApi({ query: query.value });
  } catch (reason) {
    error.value = errorMessage({ reason, fallback: '無法取得帳號清單' });
  } finally {
    loading.value = false;
  }
}

/** 重新載入帳號與角色。 */
async function reload() {
  try {
    roles.value = can({ user: actor.value, permission: 'role.read' }) ? await listRolesApi() : [];
  } catch (reason) {
    error.value = errorMessage({ reason, fallback: '無法取得角色清單' });
  }
  await loadUsers();
}

/**
 * 表格排序或換頁。
 * @param next 新的列表條件。
 */
async function changeQuery(next: ListQuery) {
  query.value = next;
  await loadUsers();
}

/** 以關鍵字重新搜尋，回到第一頁。 */
async function search() {
  await changeQuery({ ...query.value, page: 1 });
}

/** 新增帳號；成功後清空表單（含密碼）並重新載入。 */
async function create() {
  saving.value = true;
  error.value = '';
  try {
    await createUserApi({ ...draft.value, email: draft.value.email.trim(), displayName: draft.value.displayName.trim() });
    draft.value = { email: '', displayName: '', password: '', roleId: null, dataScope: 'own' };
    await reload();
  } catch (reason) {
    error.value = errorMessage({ reason, fallback: '新增帳號失敗' });
  } finally {
    draft.value.password = '';
    saving.value = false;
  }
}

/**
 * 啟用或停用帳號。
 * @param user 帳號。
 */
async function toggleActive(user: UserSummary) {
  error.value = '';
  try {
    await setUserActiveApi({ id: user.id, isActive: !user.isActive });
    await reload();
  } catch (reason) {
    error.value = errorMessage({ reason, fallback: '更新帳號狀態失敗' });
  }
}

onMounted(async () => {
  actor.value = await loadCurrentUser().catch(() => null);
  if (can({ user: actor.value, permission: 'user.read' })) await reload();
});
</script>

<template>
  <AdminShell title="帳號" permission="user.read">
    <p v-if="error" role="alert">{{ error }}</p>
    <form v-if="canCreate && actor" class="users-page__form" @submit.prevent="create">
      <FormField label="電子郵件"><input v-model="draft.email" type="email" autocomplete="off" required /></FormField>
      <FormField label="顯示名稱"><input v-model="draft.displayName" required maxlength="100" /></FormField>
      <FormField label="初始密碼（12 字以上）"><input v-model="draft.password" type="password" autocomplete="new-password" required minlength="12" maxlength="128" /></FormField>
      <FormField label="角色"><RoleSelect v-model="draft.roleId" :roles="roles" /></FormField>
      <FormField label="資料範圍"><DataScopeSelect v-model="draft.dataScope" :max="actor.dataScope" /></FormField>
      <button type="submit" :disabled="saving">新增帳號</button>
    </form>
    <form class="users-page__search" role="search" @submit.prevent="search">
      <input v-model="query.keyword" type="search" placeholder="搜尋名稱或電子郵件" aria-label="搜尋帳號" maxlength="100" />
      <button type="submit" :disabled="loading">搜尋</button>
    </form>
    <DataTable :data="page.items" :columns="columns" :total="page.total" :query="query" :loading="loading" @change="changeQuery">
      <template #cell="{ columnId, record }">
        <template v-if="columnId === 'actions'">
          <button type="button" @click="selectedId = record.id">授權</button>
          <button v-if="canUpdate && record.id !== actor?.id" type="button" @click="toggleActive(record)">{{ record.isActive ? '停用' : '啟用' }}</button>
        </template>
      </template>
    </DataTable>
    <UserAccessPanel v-if="selectedId !== null && actor" :key="selectedId" :user-id="selectedId" :roles="roles" :actor="actor" @changed="reload" @close="selectedId = null" />
  </AdminShell>
</template>

<style scoped>
.users-page__form {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
  gap: 12px;
  align-items: end;
}

.users-page__search {
  display: flex;
  gap: 8px;
  margin: 16px 0 8px;
}
</style>
