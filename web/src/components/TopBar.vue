<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { rizui_button } from 'riz-ui';
import { liveState, openApprovalDialog, reconnectLive, refreshBadges } from '@/stores/events';
import { helpActionLabel, helpStatusLabel } from '@/utils/format';

const route = useRoute();
const router = useRouter();
const aiPanelOpen = ref(false);

const pageTitle = computed(() => (route.meta.title as string | undefined) ?? 'MistakeBook');
const approvalCount = computed(() => liveState.approvals.length);
const aiCount = computed(() => liveState.aiRequestsPending.length);

const sseLabel = computed(() => {
  switch (liveState.status) {
    case 'connected':
      return '实时通道已连接';
    case 'connecting':
      return '实时通道连接中';
    case 'reconnecting':
      return '实时通道重连中';
    default:
      return liveState.shutdownRequested ? '服务已退出' : '实时通道已断开';
  }
});

const sseTitle = computed(() => {
  if (liveState.status === 'connected') return 'SSE 实时通道已连接（点击刷新提醒计数）';
  if (liveState.shutdownRequested) return 'MistakeBook 后端已停止服务';
  return 'SSE 实时通道未连接（点击重连）';
});

function onSseClick(): void {
  if (liveState.shutdownRequested) return;
  if (liveState.status === 'connected') {
    void refreshBadges();
  } else {
    reconnectLive();
  }
}

function goQuestion(questionId: string): void {
  aiPanelOpen.value = false;
  void router.push(`/questions/${encodeURIComponent(questionId)}`);
}
</script>

<template>
  <header class="topbar">
    <div class="topbar-title">
      <strong>{{ pageTitle }}</strong>
      <span>个人高考全科错题数据库 · MistakeBook</span>
    </div>
    <div class="topbar-actions">
      <rizui_button
        text="新建错题"
        l-icon="fa-solid fa-plus"
        primary
        @click="router.push('/questions/new')"
      />
      <button
        class="tb-pill"
        type="button"
        title="待确认的新增细类申请（AI 申请必须经用户确认）"
        @click="openApprovalDialog()"
      >
        <i class="fa-solid fa-tag"></i>
        <span>细类确认</span>
        <span v-if="approvalCount > 0" class="tb-count">{{ approvalCount }}</span>
      </button>
      <div class="tb-pop-wrap">
        <button
          class="tb-pill"
          type="button"
          title="等待接单 / 正在批改的 AI 求助请求"
          @click="aiPanelOpen = !aiPanelOpen"
        >
          <i class="fa-solid fa-robot"></i>
          <span>AI 求助</span>
          <span v-if="aiCount > 0" class="tb-count is-info">{{ aiCount }}</span>
        </button>
        <template v-if="aiPanelOpen">
          <div class="tb-pop-backdrop" @click="aiPanelOpen = false"></div>
          <div class="tb-pop-panel">
            <div class="tb-pop-head">
              <span>待处理 AI 求助（{{ aiCount }}）</span>
              <rizui_button text="刷新" l-icon="fa-solid fa-rotate" @click="refreshBadges" />
            </div>
            <div v-if="liveState.aiRequestsPending.length === 0" class="mb-muted" style="padding: 8px 2px">
              当前没有等待或处理中的求助请求。
            </div>
            <div
              v-for="item in liveState.aiRequestsPending"
              :key="item.id"
              class="tb-request-item"
              style="cursor: pointer"
              @click="goQuestion(item.question_id)"
            >
              <div class="tb-request-top">
                <span class="mb-chip is-subject">{{ item.question_subject ?? '未知科目' }}</span>
                <span class="mb-chip is-type">{{ item.question_type ?? '未知题型' }}</span>
                <span class="mb-chip" :class="`is-status-${item.status}`">
                  {{ helpActionLabel(item.action_type) }} · {{ helpStatusLabel(item.status) }}
                </span>
              </div>
              <div class="tb-request-preview">{{ item.question_preview }}</div>
            </div>
          </div>
        </template>
      </div>
      <button class="tb-pill" type="button" :title="sseTitle" @click="onSseClick">
        <span class="sse-dot" :class="`is-${liveState.status}`"></span>
        <span>{{ sseLabel }}</span>
      </button>
    </div>
  </header>
</template>
