<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { rizui_nav, type NavItem } from 'riz-ui';
import PendingApprovalDialog from '@/components/PendingApprovalDialog.vue';
import ToastHost from '@/components/ToastHost.vue';
import TopBar from '@/components/TopBar.vue';
import { disconnectLive, initLive } from '@/stores/events';

const route = useRoute();
const router = useRouter();

const navItems: NavItem[] = [
  { id: 'manage', label: '搜索与管理', icon: 'fa-solid fa-magnifying-glass' },
  { id: 'practice', label: '做题模式', icon: 'fa-solid fa-pen-to-square' },
  { id: 'compose', label: '组卷与导出', icon: 'fa-solid fa-file-export' },
  { id: 'tags', label: '知识点管理', icon: 'fa-solid fa-tags' },
  { id: 'recycle', label: '回收站', icon: 'fa-solid fa-trash-can' },
  { id: 'data', label: '数据管理', icon: 'fa-solid fa-database' },
  { id: 'mcp', label: 'MCP 管理', icon: 'fa-solid fa-plug' },
];

const navRoutes: Record<string, string> = {
  manage: '/',
  practice: '/practice',
  compose: '/compose',
  tags: '/tags',
  recycle: '/recycle',
  data: '/data',
  mcp: '/mcp-manage',
};

const collapsed = ref(typeof window !== 'undefined' ? window.innerWidth < 980 : false);

const activeNav = computed(() => {
  const path = route.path;
  if (path.startsWith('/practice')) return 'practice';
  if (path.startsWith('/compose')) return 'compose';
  if (path.startsWith('/tags')) return 'tags';
  if (path.startsWith('/recycle')) return 'recycle';
  if (path.startsWith('/data')) return 'data';
  if (path.startsWith('/mcp-manage')) return 'mcp';
  return 'manage';
});

function onSelect(item: NavItem): void {
  const id = String(item.id ?? '');
  const target = navRoutes[id];
  if (target) {
    void router.push(target).catch(() => {});
  }
}

function handleResize(): void {
  if (window.innerWidth < 768) collapsed.value = true;
}

onMounted(() => {
  initLive(router);
  window.addEventListener('resize', handleResize);
});

onBeforeUnmount(() => {
  disconnectLive();
  window.removeEventListener('resize', handleResize);
});
</script>

<template>
  <div class="app-shell">
    <rizui_nav
      class="app-nav"
      :items="navItems"
      :model-value="activeNav"
      :collapsed="collapsed"
      collapsible
      fixed
      bordered
      title="MistakeBook"
      icon="fa-solid fa-book-open"
      :width="228"
      :collapsed-width="62"
      :inset="12"
      @select="onSelect"
      @update:collapsed="collapsed = $event"
      @brand-click="router.push('/')"
    />
    <div class="app-main">
      <TopBar />
      <main class="app-content">
        <router-view />
      </main>
    </div>
    <PendingApprovalDialog />
    <ToastHost />
  </div>
</template>
