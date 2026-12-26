<script setup lang="ts">
import { computed, ref } from 'vue';
import { rizui_button, rizui_dialog, rizui_infobox } from 'riz-ui';
import type { PendingTagApproval } from '@/api/types';
import {
  closeApprovalDialog,
  liveState,
  refreshApprovals,
  resolveApproval,
} from '@/stores/events';
import { formatDateTime } from '@/utils/format';

const busyId = ref<string | null>(null);
const approvals = computed(() => liveState.approvals);

function onShowChange(value: boolean): void {
  if (value) {
    liveState.approvalDialogOpen = true;
  } else {
    closeApprovalDialog();
  }
}

async function act(approval: PendingTagApproval, decision: 'approve' | 'reject'): Promise<void> {
  if (busyId.value !== null) return;
  busyId.value = approval.id;
  try {
    await resolveApproval(approval.id, decision);
  } finally {
    busyId.value = null;
  }
}

function refresh(): void {
  void refreshApprovals();
}
</script>

<template>
  <rizui_dialog
    :show="liveState.approvalDialogOpen"
    title="待确认的新增细类申请"
    icon="fa-solid fa-tag"
    width="700px"
    @update:show="onShowChange"
  >
    <rizui_infobox
      type="warn"
      text="AI 申请新建细类必须由你确认。批准后将在大类下创建细类（created_by = ai_approved）；若同名细类已存在则复用已有细类，不会重复创建。"
    />
    <div v-if="approvals.length === 0" class="mb-empty">
      <i class="fa-solid fa-circle-check"></i>
      <strong>暂无待确认的细类申请</strong>
      <span>AI 申请新建细类时会在这里弹出确认卡。</span>
    </div>
    <div
      v-for="approval in approvals"
      :key="approval.id"
      class="approval-card"
      :style="
        approval.id === liveState.focusedApprovalId
          ? 'outline: 2px solid color-mix(in srgb, var(--rizui_themecolor) 45%, transparent);'
          : undefined
      "
    >
      <div class="approval-main">
        <div class="approval-title">
          <span class="mb-chip is-subject">{{ approval.subject }}</span>
          <span class="mb-chip is-tag">
            {{ approval.book_label ? `${approval.book_label} · ` : '' }}{{ approval.major_name }}
          </span>
          <span>→ {{ approval.proposed_name }}</span>
        </div>
        <div class="approval-reason">
          <template v-if="approval.reason">{{ approval.reason }}</template>
          <span v-else class="mb-muted">（未填写理由）</span>
        </div>
        <div class="mb-muted" style="margin-top: 4px">
          申请时间：{{ formatDateTime(approval.created_at) }}
        </div>
      </div>
      <div class="approval-actions">
        <rizui_button
          text="批准新建"
          l-icon="fa-solid fa-check"
          primary
          :disabled="busyId !== null"
          @click="act(approval, 'approve')"
        />
        <rizui_button
          text="驳回"
          l-icon="fa-solid fa-xmark"
          danger
          :disabled="busyId !== null"
          @click="act(approval, 'reject')"
        />
      </div>
    </div>
    <template #footer>
      <rizui_button text="刷新" l-icon="fa-solid fa-rotate" @click="refresh" />
      <rizui_button text="关闭" @click="closeApprovalDialog" />
    </template>
  </rizui_dialog>
</template>
