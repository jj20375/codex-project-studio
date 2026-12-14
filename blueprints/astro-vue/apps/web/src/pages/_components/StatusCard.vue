<!-- @file 顯示後端與資料庫狀態；資料由 statusApi 取得，外框沿用 BaseCard。 -->
<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import BaseCard from '@/app/components/BaseCard.vue';
import { databaseStates, fetchStatusApi, type StatusResponse } from '@/shared/api/statusApi';

/** 最近一次取得的狀態；尚未取得時為 null。 */
const status = ref<StatusResponse | null>(null);
/** 取得失敗時給使用者看的訊息。 */
const error = ref('');
/** 元件卸載時取消尚未完成的請求。 */
const controller = new AbortController();

onMounted(async () => {
  try {
    status.value = await fetchStatusApi({ signal: controller.signal });
  } catch (reason) {
    if (!controller.signal.aborted) error.value = reason instanceof Error ? reason.message : '無法取得服務狀態';
  }
});
onBeforeUnmount(() => controller.abort());
</script>

<template>
  <BaseCard title="服務狀態">
    <p v-if="error" role="alert">{{ error }}</p>
    <dl v-else-if="status">
      <dt>服務</dt>
      <dd>{{ status.service }}</dd>
      <dt>資料庫</dt>
      <dd>{{ databaseStates[status.database] }}</dd>
    </dl>
    <p v-else>讀取中…</p>
  </BaseCard>
</template>
