<!-- @file 帳號管理頁：列出帳號、新增帳號、啟用停用，並開啟授權面板調整角色、資料範圍與個人授權。 -->
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { listRolesApi, type Role } from '../accessApi';
import { errorMessage } from '../apiClient';
import { dataScopes, type CurrentUser, type DataScope } from '../authTypes';
import { can, loadCurrentUser } from '../currentUser';
import FormField from '../ui/FormField.vue';
import { createUserApi, listUsersApi, setUserActiveApi, type UserSummary } from '../usersApi';
import AdminShell from './AdminShell.vue';
import DataScopeSelect from './DataScopeSelect.vue';
import RoleSelect from './RoleSelect.vue';
import UserAccessPanel from './UserAccessPanel.vue';

/** 目前登入者，用來決定可用的操作。 */
const actor = ref<CurrentUser | null>(null);
/** 帳號清單。 */
const users = ref<UserSummary[]>([]);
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

/** 重新載入帳號與角色。 */
async function reload() {
  try {
    const [userList, roleList] = await Promise.all([
      listUsersApi(),
      can({ user: actor.value, permission: 'role.read' }) ? listRolesApi() : Promise.resolve([]),
    ]);
    users.value = userList;
    roles.value = roleList;
  } catch (reason) {
    error.value = errorMessage({ reason, fallback: '無法取得帳號清單' });
  }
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
    <table class="users-page__table">
      <thead>
        <tr><th>名稱</th><th>電子郵件</th><th>角色</th><th>資料範圍</th><th>狀態</th><th>操作</th></tr>
      </thead>
      <tbody>
        <tr v-for="user in users" :key="user.id">
          <td>{{ user.displayName }}</td>
          <td>{{ user.email }}</td>
          <td>{{ user.roleName ?? '—' }}</td>
          <td>{{ dataScopes[user.dataScope] }}</td>
          <td>{{ user.isActive ? '啟用' : '停用' }}</td>
          <td>
            <button type="button" @click="selectedId = user.id">授權</button>
            <button v-if="canUpdate && user.id !== actor?.id" type="button" @click="toggleActive(user)">{{ user.isActive ? '停用' : '啟用' }}</button>
          </td>
        </tr>
      </tbody>
    </table>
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

.users-page__table {
  width: 100%;
  border-collapse: collapse;
  text-align: left;
}
</style>
