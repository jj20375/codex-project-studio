<!-- @file 通知鈴鐺（站內通知能力）：顯示未讀數與最近的通知，點選後標成已讀並前往連結。勾選即時推送能力時由推送觸發更新、重新連線後補查；沒有時每分鐘查詢一次未讀數。SessionBar 會自動放進這個資料夾的元件。 -->
<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { errorMessage } from '@/shared/api/apiClient';
import { listNotificationsApi, markAllNotificationsReadApi, markNotificationReadApi, notificationCreatedEvent, unreadCountApi, type AppNotification } from '@/shared/api/notificationsApi';
import { appPath } from '@/shared/routing/appPath';

/** 即時推送能力提供的 composable 介面；沒有勾選時不存在。 */
interface RealtimeModule {
  /** 註冊事件與重新連線的處理函式。 */
  useRealtime(): { on(input: { name: string; handler: (payload: unknown) => void }): void; onReconnected(handler: () => void): void };
}

/** 沒有即時推送時查詢未讀數的間隔，毫秒。 */
const pollIntervalMs = 60_000;
/** 面板顯示的筆數。 */
const panelSize = 5;

/** 勾選即時推送能力時存在。 */
const realtime = Object.values(import.meta.glob<RealtimeModule>('../../../shared/realtime/useRealtime.ts', { eager: true }))[0] ?? null;

/** 未讀數。 */
const unread = ref(0);
/** 面板是否展開。 */
const open = ref(false);
/** 面板中的通知。 */
const items = ref<AppNotification[]>([]);
/** 面板第一次展開、清單還沒載入時為 true，避免先閃過「目前沒有通知」。 */
const loading = ref(false);
/** 操作失敗時的訊息。 */
const error = ref('');
/** 定期查詢的計時器；有即時推送時為 null。 */
let timer: ReturnType<typeof setInterval> | null = null;

/** 重新查詢未讀數；面板展開時一併更新清單。 */
async function refresh() {
  try {
    if (open.value) {
      const page = await listNotificationsApi({ pageSize: panelSize });
      items.value = page.items;
      unread.value = page.unreadCount;
    } else {
      unread.value = await unreadCountApi();
    }
    error.value = '';
  } catch (reason) {
    error.value = errorMessage({ reason, fallback: '無法取得通知' });
  }
}

/** 展開或收起面板。 */
async function toggle() {
  open.value = !open.value;
  if (!open.value) return;
  loading.value = items.value.length === 0;
  await refresh();
  loading.value = false;
}

/**
 * 點選通知：標成已讀，有連結時前往。
 * @param item 通知。
 */
async function select(item: AppNotification) {
  try {
    if (item.readAt === null) await markNotificationReadApi(item.id);
    if (item.linkPath !== null) window.location.assign(appPath(item.linkPath));
    else await refresh();
  } catch (reason) {
    error.value = errorMessage({ reason, fallback: '無法標示已讀' });
  }
}

/** 全部標成已讀。 */
async function markAll() {
  try {
    await markAllNotificationsReadApi();
    await refresh();
  } catch (reason) {
    error.value = errorMessage({ reason, fallback: '無法標示已讀' });
  }
}

/** 切回分頁時補查一次。 */
function onVisible() {
  if (document.visibilityState === 'visible') void refresh();
}

if (realtime !== null) {
  const connection = realtime.useRealtime();
  connection.on({ name: notificationCreatedEvent, handler: () => void refresh() });
  connection.onReconnected(() => void refresh());
}

onMounted(() => {
  void refresh();
  if (realtime === null) timer = setInterval(() => void refresh(), pollIntervalMs);
  document.addEventListener('visibilitychange', onVisible);
});

onBeforeUnmount(() => {
  if (timer !== null) clearInterval(timer);
  document.removeEventListener('visibilitychange', onVisible);
});
</script>

<template>
  <div class="notification-bell">
    <button type="button" :aria-expanded="open" aria-haspopup="true" :aria-label="`通知，${unread} 則未讀`" @click="toggle">
      通知<span v-if="unread > 0" class="notification-bell__badge" data-testid="unread-count">{{ unread > 99 ? '99+' : unread }}</span>
    </button>
    <div v-if="open" class="notification-bell__panel" role="dialog" aria-label="最近的通知">
      <p v-if="error" role="alert">{{ error }}</p>
      <p v-else-if="loading">載入中…</p>
      <p v-else-if="items.length === 0">目前沒有通知</p>
      <ul v-else>
        <li v-for="item in items" :key="item.id" :class="{ 'notification-bell__unread': item.readAt === null }">
          <button type="button" @click="select(item)">
            <strong>{{ item.title }}</strong>
            <small>{{ new Date(item.createdAt).toLocaleString('zh-TW') }}</small>
          </button>
        </li>
      </ul>
      <div class="notification-bell__actions">
        <button type="button" :disabled="unread === 0" @click="markAll">全部標為已讀</button>
        <a :href="appPath('/notifications')">查看全部</a>
      </div>
    </div>
  </div>
</template>

<style scoped>
.notification-bell {
  position: relative;
}

.notification-bell__badge {
  margin-left: 4px;
  padding: 0 6px;
  border-radius: 10px;
  background: #cf222e;
  color: #fff;
  font-size: 12px;
}

.notification-bell__panel {
  position: absolute;
  right: 0;
  z-index: 10;
  width: 320px;
  padding: 8px;
  border: 1px solid #d0d7de;
  border-radius: 6px;
  background: #fff;
  box-shadow: 0 4px 12px rgb(0 0 0 / 12%);
}

.notification-bell__panel ul {
  margin: 0;
  padding: 0;
  list-style: none;
}

.notification-bell__panel li button {
  display: grid;
  width: 100%;
  padding: 6px;
  border: 0;
  background: none;
  text-align: left;
  cursor: pointer;
}

.notification-bell__unread {
  background: #ddf4ff;
}

.notification-bell__actions {
  display: flex;
  justify-content: space-between;
  margin-top: 8px;
}
</style>
