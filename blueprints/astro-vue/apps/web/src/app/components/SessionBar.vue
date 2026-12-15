<!-- @file 顯示目前登入者與登出按鈕；未登入時提供登入連結。登入狀態一律向後端查詢，不從瀏覽器儲存空間讀取。勾選的能力在 sessionWidgets/ 放的元件（例如通知鈴鐺）會在登入後自動顯示。 -->
<script setup lang="ts">
import { computed, onMounted, ref, type Component } from 'vue';
import { visibleAdminLinks } from '@/app/adminNav';
import { errorMessage } from '@/shared/api/apiClient';
import { logoutApi, type CurrentUser } from '@/shared/api/authApi';
import { appPath } from '@/shared/routing/appPath';
import { loadCurrentUser } from '@/shared/session/currentUser';

/** 勾選的能力帶來的登入後元件（例如通知鈴鐺），依檔名排序。 */
const widgets = Object.entries(import.meta.glob<{ default: Component }>('./sessionWidgets/*.vue', { eager: true }))
  .sort(([left], [right]) => left.localeCompare(right))
  .map(([path, module]) => ({ path, component: module.default }));

/** 目前登入者；未登入為 null，尚未查詢完成為 undefined。 */
const user = ref<CurrentUser | null | undefined>(undefined);
/** 查詢或登出失敗時給使用者看的訊息。 */
const error = ref('');
/** 有任何管理功能可用時顯示「管理」連結。 */
const hasAdmin = computed(() => visibleAdminLinks(user.value ?? null).length > 0);

onMounted(async () => {
  try {
    user.value = await loadCurrentUser();
  } catch (reason) {
    error.value = errorMessage({ reason, fallback: '無法取得登入狀態' });
  }
});

/** 登出後整頁重新載入，讓各元件回到未登入狀態。 */
async function logout() {
  try {
    await logoutApi();
    window.location.assign(appPath('/login'));
  } catch (reason) {
    error.value = errorMessage({ reason, fallback: '登出失敗，請稍後再試' });
  }
}
</script>

<template>
  <nav class="session-bar" aria-label="登入狀態">
    <p v-if="error" role="alert">{{ error }}</p>
    <template v-else-if="user">
      <component :is="widget.component" v-for="widget in widgets" :key="widget.path" />
      <span>{{ user.displayName }}（{{ user.roleName ?? '未指派角色' }}）</span>
      <a v-if="hasAdmin" :href="appPath('/admin')">管理</a>
      <button type="button" @click="logout">登出</button>
    </template>
    <a v-else-if="user === null" :href="appPath('/login')">員工登入</a>
  </nav>
</template>

<style scoped>
.session-bar {
  display: flex;
  gap: 12px;
  align-items: center;
  justify-content: flex-end;
  min-height: 32px;
}
</style>
