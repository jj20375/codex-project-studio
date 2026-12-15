<!-- @file 通知頁：分頁列出自己的通知，可只看未讀、逐則或全部標為已讀；點選有連結的通知會前往該頁。勾選即時推送能力時新通知到達會自動更新。 -->
<script setup lang="ts">
import { onMounted, ref } from 'vue';
import AdminShell from '@/app/components/AdminShell.vue';
import { errorMessage } from '@/shared/api/apiClient';
import { listNotificationsApi, markAllNotificationsReadApi, markNotificationReadApi, notificationCreatedEvent, type AppNotification, type NotificationPage } from '@/shared/api/notificationsApi';
import { appPath } from '@/shared/routing/appPath';

/** 即時推送能力提供的 composable 介面；沒有勾選時不存在。 */
interface RealtimeModule {
  /** 註冊事件與重新連線的處理函式。 */
  useRealtime(): { on(input: { name: string; handler: (payload: unknown) => void }): void; onReconnected(handler: () => void): void };
}

/** 每頁筆數。 */
const pageSize = 20;
/** 勾選即時推送能力時存在。 */
const realtime = Object.values(import.meta.glob<RealtimeModule>('../../../shared/realtime/useRealtime.ts', { eager: true }))[0] ?? null;

/** 目前這一頁。 */
const result = ref<NotificationPage>({ total: 0, unreadCount: 0, page: 1, pageSize, items: [] });
/** 只看未讀。 */
const unreadOnly = ref(false);
/** 查詢中。 */
const loading = ref(false);
/** 操作失敗時的訊息。 */
const error = ref('');

/**
 * 查詢指定頁。
 * @param page 頁碼。
 */
async function load(page = result.value.page) {
  loading.value = true;
  try {
    result.value = await listNotificationsApi({ unread: unreadOnly.value, page, pageSize });
    error.value = '';
  } catch (reason) {
    error.value = errorMessage({ reason, fallback: '無法取得通知' });
  } finally {
    loading.value = false;
  }
}

/**
 * 點選通知：標成已讀，有連結時前往。
 * @param item 通知。
 */
async function select(item: AppNotification) {
  try {
    if (item.readAt === null) await markNotificationReadApi(item.id);
    if (item.linkPath !== null) window.location.assign(appPath(item.linkPath));
    else await load();
  } catch (reason) {
    error.value = errorMessage({ reason, fallback: '無法標示已讀' });
  }
}

/** 全部標成已讀。 */
async function markAll() {
  try {
    await markAllNotificationsReadApi();
    await load(1);
  } catch (reason) {
    error.value = errorMessage({ reason, fallback: '無法標示已讀' });
  }
}

if (realtime !== null) {
  const connection = realtime.useRealtime();
  connection.on({ name: notificationCreatedEvent, handler: () => void load() });
  connection.onReconnected(() => void load());
}

onMounted(() => load(1));
</script>

<template>
  <AdminShell title="通知">
    <p v-if="error" role="alert">{{ error }}</p>
    <div class="notifications__toolbar">
      <label><input v-model="unreadOnly" type="checkbox" @change="load(1)" /> 只看未讀</label>
      <span>未讀 {{ result.unreadCount }} 則</span>
      <button type="button" :disabled="result.unreadCount === 0" @click="markAll">全部標為已讀</button>
    </div>
    <p v-if="!loading && result.items.length === 0">目前沒有通知</p>
    <ul class="notifications__list">
      <li v-for="item in result.items" :key="item.id" :class="{ 'notifications__unread': item.readAt === null }">
        <button type="button" @click="select(item)">
          <strong>{{ item.title }}</strong>
          <span v-if="item.body" class="notifications__body">{{ item.body }}</span>
          <small>{{ new Date(item.createdAt).toLocaleString('zh-TW') }}</small>
        </button>
      </li>
    </ul>
    <nav class="notifications__pager" aria-label="分頁">
      <button type="button" :disabled="loading || result.page <= 1" @click="load(result.page - 1)">上一頁</button>
      <span>第 {{ result.page }} 頁，共 {{ Math.max(1, Math.ceil(result.total / pageSize)) }} 頁</span>
      <button type="button" :disabled="loading || result.page * pageSize >= result.total" @click="load(result.page + 1)">下一頁</button>
    </nav>
  </AdminShell>
</template>

<style scoped>
.notifications__toolbar,
.notifications__pager {
  display: flex;
  gap: 16px;
  align-items: center;
}

.notifications__list {
  display: grid;
  gap: 4px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.notifications__list button {
  display: grid;
  gap: 2px;
  width: 100%;
  padding: 8px;
  border: 1px solid #d0d7de;
  border-radius: 6px;
  background: #fff;
  text-align: left;
  cursor: pointer;
}

.notifications__unread button {
  background: #ddf4ff;
}

.notifications__body {
  white-space: pre-wrap;
}
</style>
