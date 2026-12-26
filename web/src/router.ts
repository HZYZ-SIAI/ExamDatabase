import { createRouter, createWebHistory } from 'vue-router';

const router = createRouter({
  history: createWebHistory(),
  scrollBehavior: () => ({ top: 0 }),
  routes: [
    {
      path: '/',
      name: 'manage',
      component: () => import('@/views/SearchView.vue'),
      meta: { title: '搜索与管理' },
    },
    {
      path: '/questions/new',
      name: 'create',
      component: () => import('@/views/QuestionEditView.vue'),
      meta: { title: '录入错题' },
    },
    {
      path: '/questions/:id/edit',
      name: 'edit',
      component: () => import('@/views/QuestionEditView.vue'),
      meta: { title: '编辑错题' },
    },
    {
      path: '/questions/:id',
      name: 'browse',
      component: () => import('@/views/QuestionBrowseView.vue'),
      meta: { title: '浏览错题' },
    },
    {
      path: '/practice',
      name: 'practice',
      component: () => import('@/views/PracticeView.vue'),
      meta: { title: '做题模式' },
    },
    {
      path: '/compose',
      name: 'compose',
      component: () => import('@/views/ComposeView.vue'),
      meta: { title: '组卷与导出' },
    },
    {
      path: '/tags',
      name: 'tags',
      component: () => import('@/views/TagsView.vue'),
      meta: { title: '知识点管理' },
    },
    {
      path: '/recycle',
      name: 'recycle',
      component: () => import('@/views/RecycleBinView.vue'),
      meta: { title: '回收站' },
    },
    {
      path: '/data',
      name: 'data',
      component: () => import('@/views/DataView.vue'),
      meta: { title: '数据管理' },
    },
    {
      path: '/mcp-manage',
      name: 'mcp',
      component: () => import('@/views/McpView.vue'),
      meta: { title: 'MCP 管理' },
    },
    {
      path: '/:pathMatch(.*)*',
      redirect: '/',
    },
  ],
});

export default router;
