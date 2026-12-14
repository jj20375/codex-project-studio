<!-- @file 管理首頁：列出登入者有權限的管理功能。 -->
<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { visibleAdminLinks, type AdminLink } from '@/app/adminNav';
import { loadCurrentUser } from '@/shared/session/currentUser';
import AdminShell from '@/app/components/AdminShell.vue';

/** 看得到的管理功能。 */
const links = ref<AdminLink[]>([]);

onMounted(async () => {
  links.value = visibleAdminLinks(await loadCurrentUser().catch(() => null));
});
</script>

<template>
  <AdminShell title="管理">
    <ul v-if="links.length > 0">
      <li v-for="link in links" :key="link.href"><a :href="link.href">{{ link.label }}</a></li>
    </ul>
    <p v-else>目前沒有可使用的管理功能；如需權限請洽管理員。</p>
  </AdminShell>
</template>
