<!-- @file 公開網站的最新消息列表（公開網站能力）：以匿名方式讀取已發布的消息；首頁只顯示最新幾則，最新消息頁提供分頁。內容以純文字顯示。 -->
<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { errorMessage } from '@/shared/api/apiClient';
import { listPublicNewsApi, type PublicNewsPage } from '@/shared/api/publicNewsApi';
import { appPath } from '@/shared/routing/appPath';

const props = withDefaults(defineProps<{
  /** 每頁筆數。 */
  pageSize?: number;
  /** 是否顯示分頁（首頁只顯示最新幾則時關閉）。 */
  paged?: boolean;
}>(), { pageSize: 10, paged: true });

/** 目前這一頁。 */
const result = ref<PublicNewsPage>({ total: 0, page: 1, pageSize: props.pageSize, items: [] });
/** 查詢中。 */
const loading = ref(true);
/** 讀取失敗時的訊息。 */
const error = ref('');

/**
 * 讀取指定頁。
 * @param page 頁碼。
 */
async function load(page: number) {
  loading.value = true;
  try {
    result.value = await listPublicNewsApi({ page, pageSize: props.pageSize });
    error.value = '';
  } catch (reason) {
    error.value = errorMessage({ reason, fallback: '無法取得最新消息' });
  } finally {
    loading.value = false;
  }
}

onMounted(() => load(1));
</script>

<template>
  <section class="news-list" :aria-busy="loading">
    <p v-if="error" role="alert">{{ error }}</p>
    <p v-else-if="!loading && result.items.length === 0">目前沒有消息</p>
    <article v-for="item in result.items" :key="item.id" class="news-list__item">
      <h3><a :href="appPath(`/news/post/?id=${item.id}`)">{{ item.title }}</a></h3>
      <time :datetime="item.publishedAt">{{ new Date(item.publishedAt).toLocaleDateString('zh-TW') }}</time>
      <p v-if="item.summary">{{ item.summary }}</p>
    </article>
    <nav v-if="paged && result.total > result.pageSize" class="news-list__pager" aria-label="分頁">
      <button type="button" :disabled="loading || result.page <= 1" @click="load(result.page - 1)">上一頁</button>
      <span>第 {{ result.page }} 頁，共 {{ Math.ceil(result.total / result.pageSize) }} 頁</span>
      <button type="button" :disabled="loading || result.page * result.pageSize >= result.total" @click="load(result.page + 1)">下一頁</button>
    </nav>
  </section>
</template>

<style scoped>
.news-list {
  display: grid;
  gap: 16px;
}

.news-list__item h3 {
  margin: 0 0 4px;
}

.news-list__item time {
  color: #57606a;
  font-size: 0.875rem;
}

.news-list__pager {
  display: flex;
  gap: 16px;
  align-items: center;
}
</style>
