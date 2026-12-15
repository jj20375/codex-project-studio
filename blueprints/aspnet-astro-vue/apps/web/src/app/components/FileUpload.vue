<!-- @file 共用的附件上傳元件：選檔後經 API 取得授權並送到檔案服務，顯示進度、可取消，錯誤以後端訊息顯示；大型檔案在勾選分段上傳能力時自動分段續傳。所有需要上傳附件的頁面都用這個元件，不自己寫上傳流程。 -->
<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
import { errorMessage } from '@/shared/api/apiClient';
import { uploadFile, type FileOwner } from '@/shared/api/filesApi';

const props = withDefaults(defineProps<{
  /** 附件掛在哪一筆業務資料上，由使用元件的頁面提供。 */ owner: FileOwner;
  /** 檔案選擇器的類型提示（例如 .pdf,image/*）；只影響選檔畫面，允許的類型由後端決定。 */ accept?: string;
  /** 按鈕文字。 */ label?: string;
  /** 停用（例如沒有上傳權限）。 */ disabled?: boolean;
}>(), { accept: '', label: '上傳檔案', disabled: false });

const emit = defineEmits<{
  /** 一個檔案上傳完成且已確認；payload 為檔案對外識別碼，頁面據此重新載入附件清單。 */ uploaded: [fileId: string];
}>();

/** 上傳中的檔名；沒有上傳時為 null。 */
const uploading = ref<string | null>(null);
/** 已送出的比例（0～100）。 */
const percent = ref(0);
/** 上傳失敗的訊息。 */
const error = ref('');
/** 取消目前上傳用的控制器。 */
let controller: AbortController | null = null;

/** 是否正在上傳。 */
const busy = computed(() => uploading.value !== null);

/**
 * 依序上傳選取的檔案。
 * @param event 檔案選擇器的 change 事件。
 */
async function onSelect(event: Event) {
  const input = event.target as HTMLInputElement;
  const files = [...(input.files ?? [])];
  input.value = '';
  error.value = '';
  for (const file of files) {
    controller = new AbortController();
    uploading.value = file.name;
    percent.value = 0;
    try {
      const fileId = await uploadFile({
        file, owner: props.owner, signal: controller.signal,
        onProgress: ({ loaded, total }) => { percent.value = total > 0 ? Math.round((loaded / total) * 100) : 100; },
      });
      emit('uploaded', fileId);
    } catch (reason) {
      error.value = reason instanceof DOMException && reason.name === 'AbortError' ? '已取消上傳' : `${file.name}：${errorMessage({ reason, fallback: '上傳失敗' })}`;
      break;
    } finally {
      uploading.value = null;
      controller = null;
    }
  }
}

/** 取消目前的上傳。 */
function cancel() {
  controller?.abort();
}

onBeforeUnmount(cancel);
</script>

<template>
  <div class="file-upload">
    <label class="file-upload__button" :class="{ 'file-upload__button--disabled': disabled || busy }">
      {{ label }}
      <input type="file" multiple :accept="accept || undefined" :disabled="disabled || busy" @change="onSelect" />
    </label>
    <div v-if="uploading" class="file-upload__progress" role="status">
      <span>{{ uploading }}</span>
      <progress max="100" :value="percent">{{ percent }}%</progress>
      <span>{{ percent }}%</span>
      <button type="button" @click="cancel">取消</button>
    </div>
    <p v-if="error" class="file-upload__error" role="alert">{{ error }}</p>
  </div>
</template>

<style scoped>
.file-upload {
  display: grid;
  gap: 8px;
}

.file-upload__button {
  display: inline-block;
  width: fit-content;
  padding: 6px 12px;
  border: 1px solid #d0d7de;
  border-radius: 6px;
  cursor: pointer;
}

.file-upload__button--disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.file-upload__button input {
  display: none;
}

.file-upload__progress {
  display: flex;
  align-items: center;
  gap: 8px;
}

.file-upload__error {
  color: #cf222e;
  margin: 0;
}
</style>
