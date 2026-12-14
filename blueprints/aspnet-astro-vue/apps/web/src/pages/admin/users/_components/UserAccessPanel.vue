<!-- @file 單一帳號的授權面板：調整角色與資料範圍、新增或撤銷個人加權／禁止，並預覽合併後的有效權限。可給的權限與範圍以操作者自己為上限，後端也會檢查。 -->
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { addGrantApi, fetchUserAccessApi, listPermissionsApi, revokeGrantApi, updateUserAccessApi, type Permission, type Role, type UserAccess } from '@/shared/api/accessApi';
import { errorMessage } from '@/shared/api/apiClient';
import type { CurrentUser, DataScope } from '@/shared/types/authTypes';
import { can } from '@/shared/session/currentUser';
import FormField from '@/app/components/FormField.vue';
import DataScopeSelect from './DataScopeSelect.vue';
import RoleSelect from './RoleSelect.vue';

const props = defineProps<{
  /** 要調整的帳號。 */
  userId: number;
  /** 可選的角色。 */
  roles: Role[];
  /** 操作者。 */
  actor: CurrentUser;
}>();

const emit = defineEmits<{
  /** 授權已變更，清單需要重新載入。 */
  changed: [];
  /** 關閉面板。 */
  close: [];
}>();

/** 帳號目前的授權。 */
const access = ref<UserAccess | null>(null);
/** 權限目錄，用來顯示權限名稱；沒有 role.read 時為空，改顯示代號。 */
const permissions = ref<Permission[]>([]);
/** 編輯中的角色。 */
const roleId = ref<number | null>(null);
/** 編輯中的資料範圍。 */
const dataScope = ref<DataScope>('own');
/** 新增個人授權的表單內容。 */
const grant = ref({ permissionCode: '', effect: 'grant' as 'grant' | 'deny', reason: '', expiresAt: '' });
/** 操作失敗時的訊息。 */
const error = ref('');

/** 能不能調整授權；不能調整自己。 */
const editable = computed(() => can({ user: props.actor, permission: 'user_access.update' }) && props.userId !== props.actor.id);
/** 可以加權或禁止的權限：只能是操作者自己擁有的。 */
const grantable = computed(() => props.actor.permissions);

/**
 * 權限的顯示名稱。
 * @param code 權限代號。
 * @returns 「資源・操作」；目錄沒有時顯示代號。
 */
function nameOf(code: string): string {
  const permission = permissions.value.find(item => item.code === code);
  return permission === undefined ? code : `${permission.resourceName}・${permission.actionName}`;
}

/**
 * 套用後端回傳的授權內容。
 * @param value 授權內容。
 */
function apply(value: UserAccess) {
  access.value = value;
  roleId.value = value.roleId;
  dataScope.value = value.dataScope;
}

/**
 * 執行一個會變更授權的操作，成功後通知清單重新載入。
 * @param input 操作與失敗時的預設訊息。
 */
async function run({ action, fallback }: { action: () => Promise<UserAccess>; fallback: string }) {
  error.value = '';
  try {
    apply(await action());
    emit('changed');
  } catch (reason) {
    error.value = errorMessage({ reason, fallback });
  }
}

/** 儲存角色與資料範圍。 */
function saveAccess() {
  return run({ action: () => updateUserAccessApi({ userId: props.userId, roleId: roleId.value, dataScope: dataScope.value }), fallback: '調整授權失敗' });
}

/** 新增個人加權或禁止；到期時間以本地時間輸入，送出時轉成 UTC。 */
async function addGrant() {
  const { permissionCode, effect, reason, expiresAt } = grant.value;
  await run({
    action: () => addGrantApi({ userId: props.userId, grant: { permissionCode, effect, reason: reason.trim() || null, expiresAt: expiresAt ? new Date(expiresAt).toISOString() : null } }),
    fallback: '新增授權失敗',
  });
  if (error.value === '') grant.value = { permissionCode: '', effect: 'grant', reason: '', expiresAt: '' };
}

/**
 * 撤銷個人授權。
 * @param grantId 授權。
 */
function revoke(grantId: number) {
  return run({ action: () => revokeGrantApi({ userId: props.userId, grantId }), fallback: '撤銷授權失敗' });
}

onMounted(async () => {
  try {
    const [value, catalog] = await Promise.all([
      fetchUserAccessApi({ userId: props.userId }),
      can({ user: props.actor, permission: 'role.read' }) ? listPermissionsApi() : Promise.resolve([]),
    ]);
    permissions.value = catalog;
    apply(value);
  } catch (reason) {
    error.value = errorMessage({ reason, fallback: '無法取得帳號授權' });
  }
});
</script>

<template>
  <section class="user-access" aria-label="帳號授權">
    <header class="user-access__header">
      <h2>{{ access ? `${access.displayName} 的授權` : '帳號授權' }}</h2>
      <button type="button" @click="emit('close')">關閉</button>
    </header>
    <p v-if="error" role="alert">{{ error }}</p>
    <template v-if="access">
      <p v-if="!editable">{{ userId === actor.id ? '不能調整自己的授權。' : '您沒有調整授權的權限，以下僅供檢視。' }}</p>
      <form class="user-access__row" @submit.prevent="saveAccess">
        <FormField label="角色"><RoleSelect v-model="roleId" :roles="roles" :disabled="!editable" /></FormField>
        <FormField label="資料範圍"><DataScopeSelect v-model="dataScope" :max="actor.dataScope" :disabled="!editable" /></FormField>
        <button v-if="editable" type="submit">儲存角色與範圍</button>
      </form>

      <h3>個人加權與禁止</h3>
      <ul class="user-access__grants">
        <li v-for="item in access.grants" :key="item.id" :class="{ 'user-access__grant--inactive': !item.isEffective }">
          {{ item.effect === 'grant' ? '加權' : '禁止' }}：{{ nameOf(item.permissionCode) }}
          <small>{{ item.expiresAt ? `到 ${new Date(item.expiresAt).toLocaleString('zh-TW')}` : '永久' }}{{ item.reason ? `｜${item.reason}` : '' }}{{ item.revokedAt ? '｜已撤銷' : '' }}</small>
          <button v-if="editable && item.revokedAt === null" type="button" @click="revoke(item.id)">撤銷</button>
        </li>
        <li v-if="access.grants.length === 0">沒有個人授權</li>
      </ul>
      <form v-if="editable" class="user-access__row" @submit.prevent="addGrant">
        <FormField label="權限">
          <select v-model="grant.permissionCode" required>
            <option value="" disabled>請選擇</option>
            <option v-for="code in grantable" :key="code" :value="code">{{ nameOf(code) }}</option>
          </select>
        </FormField>
        <FormField label="效果">
          <select v-model="grant.effect">
            <option value="grant">加權</option>
            <option value="deny">禁止</option>
          </select>
        </FormField>
        <FormField label="原因"><input v-model="grant.reason" maxlength="500" /></FormField>
        <FormField label="到期時間（空白為永久）"><input v-model="grant.expiresAt" type="datetime-local" /></FormField>
        <button type="submit">新增</button>
      </form>

      <h3>有效權限預覽</h3>
      <p v-if="!access.isActive">帳號已停用，沒有任何有效權限。</p>
      <ul v-else class="user-access__effective">
        <li v-for="code in access.effectivePermissions" :key="code">{{ nameOf(code) }}</li>
        <li v-if="access.effectivePermissions.length === 0">沒有任何權限</li>
      </ul>
    </template>
  </section>
</template>

<style scoped>
.user-access {
  display: grid;
  gap: 12px;
  border: 1px solid #d0d7de;
  border-radius: 8px;
  padding: 16px;
}

.user-access__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.user-access__row {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: end;
}

.user-access__grants,
.user-access__effective {
  display: grid;
  gap: 4px;
}

.user-access__grant--inactive {
  color: #8c959f;
  text-decoration: line-through;
}
</style>
