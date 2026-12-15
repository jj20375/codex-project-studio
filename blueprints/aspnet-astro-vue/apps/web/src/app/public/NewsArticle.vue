<!-- @file 公開網站的消息內文（公開網站能力）：依網址的 id 以匿名方式讀取一則已發布的消息，更新頁面標題與描述；內文以純文字顯示（保留換行），不把內容當成 HTML。 -->
<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { errorMessage } from '@/shared/api/apiClient';
import { getPublicNewsApi, type PublicNewsItem } from '@/shared/api/publicNewsApi';
import { appPath } from '@/shared/routing/appPath';
import { siteName } from '@/shared/site/siteConfig';

/** 讀到的消息。 */
const post = ref<PublicNewsItem | null>(null);
/** 查詢中。 */
const loading = ref(true);
/** 讀取失敗時的訊息。 */
const error = ref('');

/**
 * 更新頁面標題與描述，讓分享與瀏覽紀錄顯示消息標題。
 * @param item 消息。
 */
function applyMeta(item: PublicNewsItem) {
  document.title = `${item.title}｜${siteName}`;
  document.querySelector('meta[name="description"]')?.setAttribute('content', item.summary ?? item.title);
}

onMounted(async () => {
  const id = new URLSearchParams(window.location.search).get('id');
  try {
    if (id === null) throw new Error('missing id');
    post.value = await getPublicNewsApi(id);
    applyMeta(post.value);
  } catch (reason) {
    error.value = errorMessage({ reason, fallback: '找不到這則消息' });
    document.querySelector('meta[name="robots"]')?.setAttribute('content', 'noindex');
  } finally {
    loading.value = false;
  }
});
</script>

<template>
  <article class="news-article" :aria-busy="loading">
    <p v-if="error" role="alert">{{ error }}</p>
    <template v-else-if="post">
      <h1>{{ post.title }}</h1>
      <time :datetime="post.publishedAt">{{ new Date(post.publishedAt).toLocaleDateString('zh-TW') }}</time>
      <p v-if="post.summary" class="news-article__summary">{{ post.summary }}</p>
      <div class="news-article__body">{{ post.body }}</div>
    </template>
    <p><a :href="appPath('/news/')">回最新消息</a></p>
  </article>
</template>

<style scoped>
.news-article time {
  color: #57606a;
}

.news-article__summary {
  font-weight: 600;
}

.news-article__body {
  white-space: pre-wrap;
  line-height: 1.8;
}
</style>
