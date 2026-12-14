<!-- @file 稽核紀錄頁：以共用表格列出誰在何時做了什麼（預設由新到舊，搜尋、排序、分頁由後端處理），可展開變更前後內容；只能查詢。 -->
<script setup lang="ts">
import { onMounted, ref } from 'vue';
import AdminShell from '@/app/components/AdminShell.vue';
import DataTable from '@/app/components/DataTable.vue';
import { errorMessage } from '@/shared/api/apiClient';
import { listAuditLogsApi, type AuditLog } from '@/shared/api/auditApi';
import { can, loadCurrentUser } from '@/shared/session/currentUser';
import { dataColumns, initialListQuery, type ListQuery, type PagedResult } from '@/shared/table/dataTable';

/** 目前顯示的這一頁紀錄與總筆數。 */
const page = ref<PagedResult<AuditLog>>({ total: 0, page: 1, pageSize: 20, items: [] });
/** 列表條件；預設依發生時間由新到舊，與後端的預設排序一致。 */
const query = ref<ListQuery>(initialListQuery({ sort: 'created_at', desc: true }));
/** 查詢中，表格顯示載入狀態。 */
const loading = ref(false);
/** 操作失敗時的訊息。 */
const error = ref('');

/** 建立稽核紀錄欄位的工具。 */
const column = dataColumns<AuditLog>();
/** 表格欄位；欄位 id 即後端的排序代號。 */
const columns = [
  column.accessor('createdAt', { id: 'created_at', header: '時間', enableSorting: true, meta: { width: 180 }, cell: info => new Date(info.getValue()).toLocaleString('zh-TW') }),
  column.accessor('actorName', { id: 'actor_name', header: '操作者', meta: { width: 120 } }),
  column.accessor('action', { id: 'action', header: '動作', enableSorting: true, meta: { width: 180 } }),
  column.accessor('summary', { id: 'summary', header: '摘要' }),
];

/** 依目前條件重新查詢紀錄。 */
async function load() {
  loading.value = true;
  error.value = '';
  try {
    page.value = await listAuditLogsApi({ query: query.value });
  } catch (reason) {
    error.value = errorMessage({ reason, fallback: '無法取得稽核紀錄' });
  } finally {
    loading.value = false;
  }
}

/**
 * 表格排序或換頁。
 * @param next 新的列表條件。
 */
async function changeQuery(next: ListQuery) {
  query.value = next;
  await load();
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
  if (can({ user: await loadCurrentUser().catch(() => null), permission: 'audit_log.read' })) await load();
});
</script>

<template>
  <AdminShell title="稽核紀錄" permission="audit_log.read">
    <p v-if="error" role="alert">{{ error }}</p>
    <form class="audit-logs__search" role="search" @submit.prevent="changeQuery({ ...query, page: 1 })">
      <input v-model="query.keyword" type="search" placeholder="搜尋動作、操作者或摘要" aria-label="搜尋稽核紀錄" maxlength="100" />
      <button type="submit" :disabled="loading">搜尋</button>
    </form>
    <DataTable :data="page.items" :columns="columns" :total="page.total" :query="query" :loading="loading" empty-text="目前沒有紀錄" @change="changeQuery">
      <template #cell="{ columnId, record }">
        <template v-if="columnId === 'summary'">
          {{ record.summary }}
          <details v-if="record.beforeJson || record.afterJson">
            <summary>變更內容</summary>
            <pre v-if="record.beforeJson">變更前：{{ pretty(record.beforeJson) }}</pre>
            <pre v-if="record.afterJson">變更後：{{ pretty(record.afterJson) }}</pre>
          </details>
        </template>
      </template>
    </DataTable>
  </AdminShell>
</template>

<style scoped>
.audit-logs__search {
  display: flex;
  gap: 8px;
  margin-bottom: 8px;
}

pre {
  white-space: pre-wrap;
}
</style>
