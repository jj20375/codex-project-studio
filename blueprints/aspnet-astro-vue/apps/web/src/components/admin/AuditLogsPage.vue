<!-- @file 稽核紀錄頁：由新到舊列出誰在何時做了什麼，可展開變更前後內容；只能查詢。 -->
<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { errorMessage } from '../apiClient';
import { listAuditLogsApi, type AuditLog } from '../auditApi';
import { can, loadCurrentUser } from '../currentUser';
import AdminShell from './AdminShell.vue';

/** 已載入的紀錄。 */
const logs = ref<AuditLog[]>([]);
/** 還有沒有更舊的紀錄。 */
const hasMore = ref(false);
/** 操作失敗時的訊息。 */
const error = ref('');

/** 每次載入的筆數，與後端預設一致。 */
const pageSize = 50;

/** 載入下一頁（更舊的）紀錄。 */
async function loadMore() {
  try {
    const page = await listAuditLogsApi({ beforeId: logs.value.at(-1)?.id });
    logs.value = [...logs.value, ...page];
    hasMore.value = page.length === pageSize;
  } catch (reason) {
    error.value = errorMessage({ reason, fallback: '無法取得稽核紀錄' });
  }
}

/**
 * 把 JSON 字串排版成易讀格式。
 * @param json 紀錄中的 JSON。
 * @returns 縮排後的文字；無法解析時原樣回傳。
 */
function pretty(json: string): string {
  try {
    return JSON.stringify(JSON.parse(json), null, 2);
  } catch {
    return json;
  }
}

onMounted(async () => {
  if (can({ user: await loadCurrentUser().catch(() => null), permission: 'audit_log.read' })) await loadMore();
});
</script>

<template>
  <AdminShell title="稽核紀錄" permission="audit_log.read">
    <p v-if="error" role="alert">{{ error }}</p>
    <ol class="audit-logs">
      <li v-for="log in logs" :key="log.id" class="audit-logs__item">
        <time :datetime="log.createdAt">{{ new Date(log.createdAt).toLocaleString('zh-TW') }}</time>
        <strong>{{ log.actorName }}</strong>
        <span>{{ log.summary }}</span>
        <details v-if="log.beforeJson || log.afterJson">
          <summary>變更內容（{{ log.action }}）</summary>
          <pre v-if="log.beforeJson">變更前：{{ pretty(log.beforeJson) }}</pre>
          <pre v-if="log.afterJson">變更後：{{ pretty(log.afterJson) }}</pre>
        </details>
      </li>
    </ol>
    <p v-if="logs.length === 0 && !error">目前沒有紀錄</p>
    <button v-if="hasMore" type="button" @click="loadMore">載入更多</button>
  </AdminShell>
</template>

<style scoped>
.audit-logs {
  display: grid;
  gap: 8px;
  padding: 0;
  list-style: none;
}

.audit-logs__item {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  border-bottom: 1px solid #d0d7de;
  padding-bottom: 8px;
}

.audit-logs__item pre {
  white-space: pre-wrap;
}
</style>
