<!-- @file 檔案庫頁：列出共用檔案（搜尋、排序、分頁由後端處理），上傳用共用的 FileUpload 元件，下載前向後端取得短效連結。資料範圍為整個租戶的人看得到全部，其他人只看得到自己上傳的。 -->
<script setup lang="ts">
import { onMounted, ref } from 'vue';
import AdminShell from '@/app/components/AdminShell.vue';
import DataTable from '@/app/components/DataTable.vue';
import FileUpload from '@/app/components/FileUpload.vue';
import { errorMessage } from '@/shared/api/apiClient';
import { deleteFileApi, downloadUrlApi, listFilesApi, type FileOwner, type StoredFile } from '@/shared/api/filesApi';
import { can, loadCurrentUser } from '@/shared/session/currentUser';
import type { CurrentUser } from '@/shared/types/authTypes';
import { dataColumns, initialListQuery, type ListQuery, type PagedResult } from '@/shared/table/dataTable';

/** 檔案庫在後端的業務資料類型。 */
const owner: FileOwner = { ownerType: 'library', ownerId: 0 };

/** 目前登入者，決定上傳與刪除按鈕。 */
const actor = ref<CurrentUser | null>(null);
/** 目前顯示的這一頁檔案與總筆數。 */
const page = ref<PagedResult<StoredFile>>({ total: 0, page: 1, pageSize: 20, items: [] });
/** 列表條件；預設由新到舊，與後端的預設排序一致。 */
const query = ref<ListQuery>(initialListQuery({ sort: 'created_at', desc: true }));
/** 查詢中。 */
const loading = ref(false);
/** 操作失敗時的訊息。 */
const error = ref('');

/** 建立檔案欄位的工具。 */
const column = dataColumns<StoredFile>();
/** 表格欄位；欄位 id 即後端的排序代號。 */
const columns = [
  column.accessor('fileName', { id: 'original_name', header: '檔名', enableSorting: true }),
  column.accessor('sizeBytes', { id: 'size_bytes', header: '大小', enableSorting: true, meta: { width: 120, align: 'right' }, cell: info => formatSize(info.getValue()) }),
  column.accessor('createdAt', { id: 'created_at', header: '上傳時間', enableSorting: true, meta: { width: 180 }, cell: info => new Date(info.getValue()).toLocaleString('zh-TW') }),
  column.display({ id: 'actions', header: '操作', meta: { width: 160 } }),
];

/**
 * 把位元組數轉成易讀的大小。
 * @param bytes 位元組數。
 * @returns 例如 1.5 MB。
 */
function formatSize(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${unit === 0 ? value : value.toFixed(1)} ${units[unit]}`;
}

/** 依目前條件重新查詢。 */
async function load() {
  loading.value = true;
  error.value = '';
  try {
    page.value = await listFilesApi({ owner, query: query.value });
  } catch (reason) {
    error.value = errorMessage({ reason, fallback: '無法取得檔案清單' });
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
 * 下載檔案：先取得短效連結再開啟。
 * @param file 檔案。
 */
async function download(file: StoredFile) {
  try {
    window.location.assign(await downloadUrlApi({ fileId: file.fileId }));
  } catch (reason) {
    error.value = errorMessage({ reason, fallback: '無法下載檔案' });
  }
}

/**
 * 刪除檔案。
 * @param file 檔案。
 */
async function remove(file: StoredFile) {
  if (!window.confirm(`確定要刪除「${file.fileName}」嗎？`)) return;
  try {
    await deleteFileApi(file.fileId);
    await load();
  } catch (reason) {
    error.value = errorMessage({ reason, fallback: '刪除失敗' });
  }
}

onMounted(async () => {
  actor.value = await loadCurrentUser().catch(() => null);
  if (can({ user: actor.value, permission: 'file.read' })) await load();
});
</script>

<template>
  <AdminShell title="檔案庫" permission="file.read">
    <p v-if="error" role="alert">{{ error }}</p>
    <div class="files__toolbar">
      <FileUpload :owner="owner" :disabled="!can({ user: actor, permission: 'file.create' })" @uploaded="changeQuery({ ...query, page: 1 })" />
      <form class="files__search" role="search" @submit.prevent="changeQuery({ ...query, page: 1 })">
        <input v-model="query.keyword" type="search" placeholder="搜尋檔名" aria-label="搜尋檔名" maxlength="100" />
        <button type="submit" :disabled="loading">搜尋</button>
      </form>
    </div>
    <DataTable :data="page.items" :columns="columns" :total="page.total" :query="query" :loading="loading" row-key="fileId" empty-text="目前沒有檔案" @change="changeQuery">
      <template #cell="{ columnId, record }">
        <template v-if="columnId === 'actions'">
          <button type="button" @click="download(record)">下載</button>
          <button v-if="can({ user: actor, permission: 'file.delete' })" type="button" @click="remove(record)">刪除</button>
        </template>
      </template>
    </DataTable>
  </AdminShell>
</template>

<style scoped>
.files__toolbar {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 16px;
  margin-bottom: 8px;
}

.files__search {
  display: flex;
  gap: 8px;
}
</style>
