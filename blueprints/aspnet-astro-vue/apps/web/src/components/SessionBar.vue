<!-- @file 顯示目前登入者與登出按鈕；未登入時提供登入連結。登入狀態一律向後端查詢，不從瀏覽器儲存空間讀取。 -->
<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { fetchCurrentUserApi, logoutApi, type CurrentUser } from './authApi';

/** 目前登入者；未登入為 null，尚未查詢完成為 undefined。 */
const user = ref<CurrentUser | null | undefined>(undefined);
/** 查詢或登出失敗時給使用者看的訊息。 */
const error = ref('');
/** 元件卸載時取消尚未完成的請求。 */
const controller = new AbortController();

onMounted(async () => {
  try {
    user.value = await fetchCurrentUserApi({ signal: controller.signal });
  } catch (reason) {
    if (!controller.signal.aborted) error.value = reason instanceof Error ? reason.message : '無法取得登入狀態';
  }
});
onBeforeUnmount(() => controller.abort());

/** 登出後整頁重新載入，讓各元件回到未登入狀態。 */
async function logout() {
  try {
    await logoutApi();
    window.location.assign('/login');
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : '登出失敗，請稍後再試';
  }
}
</script>

<template>
  <nav class="session-bar" aria-label="登入狀態">
    <p v-if="error" role="alert">{{ error }}</p>
    <template v-else-if="user">
      <span>{{ user.displayName }}（{{ user.role }}）</span>
      <button type="button" @click="logout">登出</button>
    </template>
    <a v-else-if="user === null" href="/login">員工登入</a>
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
