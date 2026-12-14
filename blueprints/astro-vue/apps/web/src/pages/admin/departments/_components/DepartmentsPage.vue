<!-- @file 部門管理頁：樹狀列出部門、新增修改部門（不能移到自己的下層），並調整帳號所屬部門。可指派的部門受操作者資料範圍限制，後端會檢查。 -->
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import AdminShell from '@/app/components/AdminShell.vue';
import { errorMessage } from '@/shared/api/apiClient';
import type { CurrentUser } from '@/shared/types/authTypes';
import { can, loadCurrentUser } from '@/shared/session/currentUser';
import FormField from '@/app/components/FormField.vue';
import { listUsersApi, type UserSummary } from '@/shared/api/usersApi';
import { initialListQuery } from '@/shared/table/dataTable';
import DepartmentSelect from './DepartmentSelect.vue';
import { listDepartmentsApi, listUserDepartmentsApi, saveDepartmentApi, setUserDepartmentApi, toTree, type Department } from '@/shared/api/departmentsApi';

/** 目前登入者。 */
const actor = ref<CurrentUser | null>(null);
/** 部門清單。 */
const departments = ref<Department[]>([]);
/** 帳號清單；沒有 user.read 時為空。 */
const users = ref<UserSummary[]>([]);
/** 帳號識別碼對應的所屬部門。 */
const userDepartments = ref(new Map<number, number | null>());
/** 編輯中的部門；id 為 null 代表新增。 */
const editing = ref<{ id: number | null; parentId: number | null; type: string; name: string; isActive: boolean } | null>(null);
/** 操作失敗時的訊息。 */
const error = ref('');

/** 依樹狀順序排列的部門。 */
const tree = computed(() => toTree(departments.value));
/** 編輯中的部門自己與所有下層，不能當作上層。 */
const excluded = computed(() => {
  const id = editing.value?.id;
  if (id === null || id === undefined) return [];
  const result = new Set([id]);
  for (const node of tree.value) if (node.department.parentId !== null && result.has(node.department.parentId)) result.add(node.department.id);
  return [...result];
});
/** 能不能儲存編輯中的部門。 */
const canSave = computed(() => can({ user: actor.value, permission: editing.value?.id === null ? 'department.create' : 'department.update' }));
/** 能不能調整帳號所屬部門。 */
const canAssign = computed(() => can({ user: actor.value, permission: 'user_access.update' }));

/** 重新載入部門與帳號所屬部門。 */
async function reload() {
  try {
    const canReadUsers = can({ user: actor.value, permission: 'user.read' });
    const [departmentList, userList, assignments] = await Promise.all([
      listDepartmentsApi(),
      // 指派部門需要帳號清單；一次取到後端上限的 200 筆，帳號更多時應改成可搜尋的選擇器
      canReadUsers ? listUsersApi({ query: { ...initialListQuery(), pageSize: 200 } }).then(page => page.items) : Promise.resolve([]),
      canReadUsers ? listUserDepartmentsApi() : Promise.resolve([]),
    ]);
    departments.value = departmentList;
    users.value = userList;
    userDepartments.value = new Map(assignments.map(item => [item.userId, item.departmentId]));
  } catch (reason) {
    error.value = errorMessage({ reason, fallback: '無法取得部門清單' });
  }
}

/**
 * 開始編輯部門；不傳部門代表新增。
 * @param department 部門。
 */
function edit(department?: Department) {
  error.value = '';
  editing.value = department === undefined ? { id: null, parentId: null, type: '', name: '', isActive: true } : { ...department };
}

/** 儲存編輯中的部門。 */
async function save() {
  if (editing.value === null) return;
  error.value = '';
  try {
    const { id, parentId, type, name, isActive } = editing.value;
    await saveDepartmentApi({ id, department: { parentId, type: type.trim(), name: name.trim(), isActive } });
    editing.value = null;
    await reload();
  } catch (reason) {
    error.value = errorMessage({ reason, fallback: '儲存部門失敗' });
  }
}

/**
 * 調整帳號所屬部門。
 * @param input 帳號與部門。
 */
async function assign({ userId, departmentId }: { userId: number; departmentId: number | null }) {
  error.value = '';
  try {
    await setUserDepartmentApi({ userId, departmentId });
    userDepartments.value.set(userId, departmentId);
  } catch (reason) {
    error.value = errorMessage({ reason, fallback: '調整帳號部門失敗' });
    await reload();
  }
}

onMounted(async () => {
  actor.value = await loadCurrentUser().catch(() => null);
  if (can({ user: actor.value, permission: 'department.read' })) await reload();
});
</script>

<template>
  <AdminShell title="部門" permission="department.read">
    <p v-if="error" role="alert">{{ error }}</p>
    <div class="departments-page">
      <section aria-label="部門樹">
        <button v-if="can({ user: actor, permission: 'department.create' })" type="button" @click="edit()">新增部門</button>
        <ul class="departments-page__tree">
          <li v-for="node in tree" :key="node.department.id" :style="{ paddingLeft: `${node.depth * 20}px` }">
            <button type="button" @click="edit(node.department)">{{ node.department.name }}</button>
            <small>{{ node.department.type }}{{ node.department.isActive ? '' : '（停用）' }}</small>
          </li>
        </ul>
      </section>
      <form v-if="editing" class="departments-page__editor" @submit.prevent="save">
        <FormField label="上層部門">
          <DepartmentSelect v-model="editing.parentId" :departments="departments" :exclude="excluded" empty-label="（最上層）" :disabled="!canSave" />
        </FormField>
        <FormField label="類型代號（例如 region、store）"><input v-model="editing.type" required pattern="[a-z][a-z0-9_]{0,49}" :disabled="!canSave" /></FormField>
        <FormField label="名稱"><input v-model="editing.name" required maxlength="100" :disabled="!canSave" /></FormField>
        <label><input v-model="editing.isActive" type="checkbox" :disabled="!canSave" /> 啟用</label>
        <div>
          <button v-if="canSave" type="submit">儲存</button>
          <button type="button" @click="editing = null">取消</button>
        </div>
      </form>
    </div>
    <section v-if="users.length > 0" aria-label="帳號所屬部門">
      <h2>帳號所屬部門</h2>
      <ul class="departments-page__users">
        <li v-for="user in users" :key="user.id">
          <span>{{ user.displayName }}</span>
          <DepartmentSelect
            :model-value="userDepartments.get(user.id) ?? null"
            :departments="departments"
            empty-label="（沒有部門）"
            :disabled="!canAssign || user.id === actor?.id"
            @update:model-value="departmentId => assign({ userId: user.id, departmentId })"
          />
        </li>
      </ul>
    </section>
  </AdminShell>
</template>

<style scoped>
.departments-page {
  display: grid;
  grid-template-columns: minmax(240px, 1fr) 2fr;
  gap: 16px;
  align-items: start;
}

.departments-page__tree,
.departments-page__users {
  display: grid;
  gap: 4px;
  padding: 0;
  list-style: none;
}

.departments-page__editor {
  display: grid;
  gap: 12px;
}

.departments-page__users li {
  display: flex;
  gap: 8px;
  align-items: center;
}
</style>
