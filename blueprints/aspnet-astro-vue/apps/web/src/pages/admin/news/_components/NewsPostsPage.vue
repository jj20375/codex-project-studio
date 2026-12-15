<!-- @file 最新消息管理頁：列出消息（搜尋、排序、分頁由後端處理），可新增、修改、刪除；發布狀態與發布時間決定公開網站是否顯示，填未來時間代表排程發布。 -->
<script setup lang="ts">
import { onMounted, ref } from 'vue';
import AdminShell from '@/app/components/AdminShell.vue';
import DataTable from '@/app/components/DataTable.vue';
import FormField from '@/app/components/FormField.vue';
import { errorMessage } from '@/shared/api/apiClient';
import { createNewsPostApi, deleteNewsPostApi, listNewsPostsApi, updateNewsPostApi, type NewsPost, type NewsPostInput } from '@/shared/api/newsPostsApi';
import { appPath } from '@/shared/routing/appPath';
import { can, loadCurrentUser } from '@/shared/session/currentUser';
import type { CurrentUser } from '@/shared/types/authTypes';
import { dataColumns, initialListQuery, type ListQuery, type PagedResult } from '@/shared/table/dataTable';

/** 編輯中的表單內容；發布時間以本地時間的 datetime-local 字串編輯。 */
interface NewsForm {
  /** 標題。 */ title: string;
  /** 摘要。 */ summary: string;
  /** 內文。 */ body: string;
  /** 是否發布。 */ isPublished: boolean;
  /** 發布時間（datetime-local 格式）；空字串代表發布時以現在為準。 */ publishedAt: string;
}

/** 目前登入者，決定按鈕。 */
const actor = ref<CurrentUser | null>(null);
/** 目前這一頁。 */
const page = ref<PagedResult<NewsPost>>({ total: 0, page: 1, pageSize: 20, items: [] });
/** 列表條件；預設新的在前。 */
const query = ref<ListQuery>(initialListQuery({ sort: 'created_at', desc: true }));
/** 查詢中。 */
const loading = ref(false);
/** 操作失敗時的訊息。 */
const error = ref('');
/** 編輯中的消息：null 為未編輯，0 為新增。 */
const editingId = ref<number | null>(null);
/** 表單內容。 */
const form = ref<NewsForm>(emptyForm());
/** 儲存中。 */
const saving = ref(false);

/** 建立欄位的工具。 */
const column = dataColumns<NewsPost>();
/** 表格欄位；欄位 id 即後端的排序代號。 */
const columns = [
  column.accessor('title', { id: 'title', header: '標題', enableSorting: true }),
  column.accessor('isPublished', { id: 'is_published', header: '狀態', meta: { width: 100 }, cell: info => (info.getValue() ? '已發布' : '草稿') }),
  column.accessor('publishedAt', { id: 'published_at', header: '發布時間', enableSorting: true, meta: { width: 180 }, cell: info => formatTime(info.getValue()) }),
  column.display({ id: 'actions', header: '操作', meta: { width: 200 } }),
];

/**
 * 空白表單。
 * @returns 預設內容。
 */
function emptyForm(): NewsForm {
  return { title: '', summary: '', body: '', isPublished: false, publishedAt: '' };
}

/**
 * 顯示時間。
 * @param value ISO 8601 時間或 null。
 * @returns 本地時間文字；沒有時為「—」。
 */
function formatTime(value: string | null): string {
  return value === null ? '—' : new Date(value).toLocaleString('zh-TW');
}

/**
 * ISO 時間轉成 datetime-local 輸入框的格式（本地時間）。
 * @param value ISO 8601 時間或 null。
 * @returns 例如 2026-01-31T09:30；沒有時為空字串。
 */
function toLocalInput(value: string | null): string {
  if (value === null) return '';
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

/** 依目前條件重新查詢。 */
async function load() {
  loading.value = true;
  try {
    page.value = await listNewsPostsApi(query.value);
    error.value = '';
  } catch (reason) {
    error.value = errorMessage({ reason, fallback: '無法取得最新消息' });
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
 * 開始編輯；不帶消息時為新增。
 * @param post 要修改的消息。
 */
function edit(post?: NewsPost) {
  editingId.value = post?.id ?? 0;
  form.value = post
    ? { title: post.title, summary: post.summary ?? '', body: post.body, isPublished: post.isPublished, publishedAt: toLocalInput(post.publishedAt) }
    : emptyForm();
}

/** 儲存表單。 */
async function save() {
  if (editingId.value === null) return;
  saving.value = true;
  const input: NewsPostInput = {
    title: form.value.title,
    summary: form.value.summary || null,
    body: form.value.body,
    isPublished: form.value.isPublished,
    publishedAt: form.value.publishedAt ? new Date(form.value.publishedAt).toISOString() : null,
  };
  try {
    if (editingId.value === 0) await createNewsPostApi(input);
    else await updateNewsPostApi({ id: editingId.value, input });
    editingId.value = null;
    await load();
  } catch (reason) {
    error.value = errorMessage({ reason, fallback: '儲存失敗' });
  } finally {
    saving.value = false;
  }
}

/**
 * 刪除消息。
 * @param post 消息。
 */
async function remove(post: NewsPost) {
  if (!window.confirm(`確定要刪除「${post.title}」嗎？公開網站也會看不到。`)) return;
  try {
    await deleteNewsPostApi(post.id);
    await load();
  } catch (reason) {
    error.value = errorMessage({ reason, fallback: '刪除失敗' });
  }
}

onMounted(async () => {
  actor.value = await loadCurrentUser().catch(() => null);
  if (can({ user: actor.value, permission: 'news_post.read' })) await load();
});
</script>

<template>
  <AdminShell title="最新消息" permission="news_post.read">
    <p v-if="error" role="alert">{{ error }}</p>
    <div class="news-admin__toolbar">
      <button v-if="can({ user: actor, permission: 'news_post.create' })" type="button" @click="edit()">新增消息</button>
      <form class="news-admin__search" role="search" @submit.prevent="changeQuery({ ...query, page: 1 })">
        <input v-model="query.keyword" type="search" placeholder="搜尋標題" aria-label="搜尋標題" maxlength="100" />
        <button type="submit" :disabled="loading">搜尋</button>
      </form>
    </div>
    <form v-if="editingId !== null" class="news-admin__form" @submit.prevent="save">
      <h2>{{ editingId === 0 ? '新增消息' : '修改消息' }}</h2>
      <FormField label="標題"><input v-model="form.title" required maxlength="200" /></FormField>
      <FormField label="摘要（選填）"><input v-model="form.summary" maxlength="500" /></FormField>
      <FormField label="內文"><textarea v-model="form.body" required maxlength="20000" rows="8" /></FormField>
      <label><input v-model="form.isPublished" type="checkbox" /> 發布到公開網站</label>
      <FormField label="發布時間（選填，未填以儲存時間為準；未來時間代表排程）"><input v-model="form.publishedAt" type="datetime-local" /></FormField>
      <div class="news-admin__actions">
        <button type="submit" :disabled="saving">儲存</button>
        <button type="button" @click="editingId = null">取消</button>
      </div>
    </form>
    <DataTable :data="page.items" :columns="columns" :total="page.total" :query="query" :loading="loading" row-key="id" empty-text="目前沒有消息" @change="changeQuery">
      <template #cell="{ columnId, record }">
        <template v-if="columnId === 'actions'">
          <a v-if="record.isPublished" :href="appPath(`/news/post/?id=${record.publicId}`)" target="_blank" rel="noopener">查看</a>
          <button v-if="can({ user: actor, permission: 'news_post.update' })" type="button" @click="edit(record)">修改</button>
          <button v-if="can({ user: actor, permission: 'news_post.delete' })" type="button" @click="remove(record)">刪除</button>
        </template>
      </template>
    </DataTable>
  </AdminShell>
</template>

<style scoped>
.news-admin__toolbar {
  display: flex;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 8px;
}

.news-admin__search,
.news-admin__actions {
  display: flex;
  gap: 8px;
}

.news-admin__form {
  display: grid;
  gap: 12px;
  max-width: 720px;
  margin-bottom: 16px;
  padding: 16px;
  border: 1px solid #d0d7de;
  border-radius: 6px;
}
</style>
