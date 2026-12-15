<!-- @file 管理頁共用外框：確認登入、顯示管理選單與登入狀態；沒有該頁權限時只顯示說明。權限只影響畫面顯示，後端仍會檢查每個請求。 -->
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { visibleAdminLinks } from '@/app/adminNav';
import { errorMessage } from '@/shared/api/apiClient';
import type { CurrentUser } from '@/shared/types/authTypes';
import { appPath } from '@/shared/routing/appPath';
import { can, requireCurrentUser } from '@/shared/session/currentUser';
import SessionBar from './SessionBar.vue';

const props = defineProps<{
  /** 頁面標題。 */
  title: string;
  /** 這一頁需要的權限；管理首頁不需要。 */
  permission?: string;
}>();

/** 目前登入者；查詢完成前為 null。 */
const user = ref<CurrentUser | null>(null);
/** 查詢登入狀態失敗時的訊息。 */
const error = ref('');
/** 登入者看得到的管理選單。 */
const links = computed(() => visibleAdminLinks(user.value));
/** 登入者能不能看這一頁。 */
const allowed = computed(() => props.permission === undefined || can({ user: user.value, permission: props.permission }));

onMounted(async () => {
  try {
    user.value = await requireCurrentUser();
  } catch (reason) {
    error.value = errorMessage({ reason, fallback: '無法取得登入狀態' });
  }
});
</script>

<template>
  <div class="admin-shell">
    <header class="admin-shell__header">
      <nav class="admin-shell__nav" aria-label="管理選單">
        <a :href="appPath('/')">首頁</a>
        <a :href="appPath('/admin')">管理</a>
        <a v-for="link in links" :key="link.href" :href="appPath(link.href)">{{ link.label }}</a>
      </nav>
      <SessionBar />
    </header>
    <main class="admin-shell__main">
      <h1>{{ title }}</h1>
      <p v-if="error" role="alert">{{ error }}</p>
      <template v-else-if="user">
        <slot v-if="allowed" />
        <p v-else role="alert">您沒有這個頁面的權限</p>
      </template>
    </main>
  </div>
</template>

<style scoped>
.admin-shell {
  max-width: 1080px;
  margin: 0 auto;
  padding: 16px;
}

.admin-shell__header {
  display: flex;
  gap: 16px;
  align-items: center;
  justify-content: space-between;
  border-bottom: 1px solid #d0d7de;
  padding-bottom: 8px;
}

.admin-shell__nav {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
}

.admin-shell__main {
  display: grid;
  gap: 16px;
}
</style>
