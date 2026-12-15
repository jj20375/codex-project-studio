<!-- @file 發送公告頁：搜尋並勾選收件人，填寫標題、內文、站內連結與（選填）收件人必須擁有的權限後送出；後端會略過不在租戶內、已停用或缺少權限的帳號，回報實際收到的人數。 -->
<script setup lang="ts">
import { ref } from 'vue';
import AdminShell from '@/app/components/AdminShell.vue';
import FormField from '@/app/components/FormField.vue';
import { errorMessage } from '@/shared/api/apiClient';
import { sendAnnouncementApi } from '@/shared/api/notificationsApi';
import { listUsersApi, type UserSummary } from '@/shared/api/usersApi';
import { initialListQuery } from '@/shared/table/dataTable';

/** 標題。 */
const title = ref('');
/** 內文。 */
const body = ref('');
/** 站內連結。 */
const linkPath = ref('');
/** 收件人必須擁有的權限代號。 */
const permissionCode = ref('');
/** 搜尋收件人的關鍵字。 */
const keyword = ref('');
/** 搜尋結果。 */
const candidates = ref<UserSummary[]>([]);
/** 已選的收件人。 */
const selected = ref<UserSummary[]>([]);
/** 送出中。 */
const sending = ref(false);
/** 結果訊息。 */
const message = ref('');
/** 錯誤訊息。 */
const error = ref('');

/** 依關鍵字搜尋帳號。 */
async function search() {
  try {
    candidates.value = (await listUsersApi({ query: { ...initialListQuery(), keyword: keyword.value, pageSize: 50 } })).items.filter(user => user.isActive);
    error.value = '';
  } catch (reason) {
    error.value = errorMessage({ reason, fallback: '無法搜尋帳號' });
  }
}

/**
 * 加入或移除收件人。
 * @param user 帳號。
 */
function toggle(user: UserSummary) {
  selected.value = selected.value.some(item => item.id === user.id) ? selected.value.filter(item => item.id !== user.id) : [...selected.value, user];
}

/** 送出公告。 */
async function send() {
  sending.value = true;
  message.value = '';
  error.value = '';
  try {
    const delivered = await sendAnnouncementApi({
      title: title.value,
      body: body.value || null,
      linkPath: linkPath.value || null,
      userIds: selected.value.map(user => user.id),
      permissionCode: permissionCode.value || null,
    });
    message.value = `已送出，${delivered} 人收到`;
    title.value = '';
    body.value = '';
  } catch (reason) {
    error.value = errorMessage({ reason, fallback: '發送失敗' });
  } finally {
    sending.value = false;
  }
}
</script>

<template>
  <AdminShell title="發送通知" permission="notification.create">
    <p v-if="error" role="alert">{{ error }}</p>
    <p v-if="message" role="status">{{ message }}</p>
    <form class="send-notification" @submit.prevent="send">
      <FormField label="標題"><input v-model="title" required maxlength="200" /></FormField>
      <FormField label="內文"><textarea v-model="body" maxlength="2000" rows="4" /></FormField>
      <FormField label="站內連結（選填，以 / 開頭）"><input v-model="linkPath" maxlength="300" pattern="/[^/\s]\S*|/" placeholder="/admin" /></FormField>
      <FormField label="收件人必須擁有的權限（選填）"><input v-model="permissionCode" maxlength="100" placeholder="例如 user.read" /></FormField>
      <fieldset>
        <legend>收件人（已選 {{ selected.length }} 位）</legend>
        <div class="send-notification__search">
          <input v-model="keyword" type="search" placeholder="搜尋電子郵件或名稱" aria-label="搜尋收件人" @keydown.enter.prevent="search" />
          <button type="button" @click="search">搜尋</button>
        </div>
        <label v-for="user in [...selected, ...candidates.filter(candidate => !selected.some(item => item.id === candidate.id))]" :key="user.id" class="send-notification__user">
          <input type="checkbox" :checked="selected.some(item => item.id === user.id)" @change="toggle(user)" />
          {{ user.displayName }}（{{ user.email }}）
        </label>
      </fieldset>
      <button type="submit" :disabled="sending || selected.length === 0 || title.trim() === ''">送出</button>
    </form>
  </AdminShell>
</template>

<style scoped>
.send-notification {
  display: grid;
  gap: 12px;
  max-width: 640px;
}

.send-notification__search {
  display: flex;
  gap: 8px;
  margin-bottom: 8px;
}

.send-notification__user {
  display: block;
}
</style>
