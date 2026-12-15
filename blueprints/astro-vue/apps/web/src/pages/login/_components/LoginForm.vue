<!-- @file 員工登入表單；呼叫 authApi 登入，成功後回首頁。錯誤訊息由後端提供，不分辨帳號是否存在。 -->
<script setup lang="ts">
import { ref } from 'vue';
import BaseCard from '@/app/components/BaseCard.vue';
import { loginApi } from '@/shared/api/authApi';
import { appPath, homePath } from '@/shared/routing/appPath';

/** 輸入的電子郵件。 */
const email = ref('');
/** 輸入的密碼；送出後不論成功與否都清空，不留在畫面狀態裡。 */
const password = ref('');
/** 送出中，避免重複送出。 */
const submitting = ref(false);
/** 登入失敗時給使用者看的訊息。 */
const error = ref('');

/** 送出登入；成功後整頁導向首頁，讓各元件以新的登入狀態重新載入。 */
async function submit() {
  submitting.value = true;
  error.value = '';
  try {
    await loginApi({ email: email.value, password: password.value });
    window.location.assign(appPath(homePath));
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : '登入失敗，請稍後再試';
  } finally {
    password.value = '';
    submitting.value = false;
  }
}
</script>

<template>
  <BaseCard title="員工登入">
    <form class="login-form" @submit.prevent="submit">
      <label class="login-form__field">
        電子郵件
        <input v-model="email" type="email" autocomplete="username" required />
      </label>
      <label class="login-form__field">
        密碼
        <input v-model="password" type="password" autocomplete="current-password" required />
      </label>
      <p v-if="error" role="alert">{{ error }}</p>
      <button type="submit" :disabled="submitting">{{ submitting ? '登入中…' : '登入' }}</button>
    </form>
  </BaseCard>
</template>

<style scoped>
.login-form {
  display: grid;
  gap: 12px;
}

.login-form__field {
  display: grid;
  gap: 4px;
}
</style>
