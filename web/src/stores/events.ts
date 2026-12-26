import { reactive } from 'vue';
import type { Router } from 'vue-router';
import type { UiPage } from '@shared/constants';
import { api } from '@/api/client';
import type {
  AiRequestListItem,
  AiRequestRecord,
  AttemptLog,
  BusEvent,
  PendingTagApproval,
} from '@/api/types';
import { errorMessage } from '@/utils/format';
import { loadKnowledge } from './knowledge';
import { applyUiFilters } from './search';
import { toast } from './toasts';
import { uiStore } from './ui';

export type LiveStatus = 'connecting' | 'connected' | 'reconnecting' | 'disconnected';

export interface AiRequestEventPayload {
  request?: AiRequestRecord;
  attempt_log?: AttemptLog | null;
  applied_score_delta?: number | null;
  score_delta?: number | null;
  hint_used?: boolean;
  rule_adjusted?: boolean;
  mastery_score?: number | null;
  attempt_count?: number | null;
  cancelled?: boolean;
  note_appended?: boolean;
}

export const liveState = reactive({
  status: 'connecting' as LiveStatus,
  lastEventAt: null as string | null,
  dataRevision: 0,
  aiRequestsPending: [] as AiRequestListItem[],
  approvals: [] as PendingTagApproval[],
  approvalDialogOpen: false,
  focusedApprovalId: null as string | null,
  shutdownRequested: false,
  lastAiRequestEvent: null as AiRequestEventPayload | null,
});

let source: EventSource | null = null;
let routerRef: Router | null = null;
let connectedOnce = false;
let aiTimer: number | null = null;
let approvalTimer: number | null = null;

export function initLive(router: Router): void {
  routerRef = router;
  void refreshBadges();
  void loadKnowledge();
  connect();
}

export function disconnectLive(): void {
  if (source) {
    try {
      source.close();
    } catch {
      // 忽略
    }
    source = null;
  }
  if (aiTimer !== null) {
    window.clearTimeout(aiTimer);
    aiTimer = null;
  }
  if (approvalTimer !== null) {
    window.clearTimeout(approvalTimer);
    approvalTimer = null;
  }
  liveState.status = 'disconnected';
}

export function reconnectLive(): void {
  if (source) {
    try {
      source.close();
    } catch {
      // 忽略
    }
    source = null;
  }
  connect();
}

function connect(): void {
  if (source) return;
  liveState.status = 'connecting';
  let nextSource: EventSource;
  try {
    nextSource = new EventSource('/api/events?client=web');
  } catch {
    liveState.status = 'disconnected';
    return;
  }
  source = nextSource;

  nextSource.onopen = () => {
    liveState.status = 'connected';
  };
  nextSource.onerror = () => {
    liveState.status = nextSource.readyState === EventSource.CLOSED ? 'disconnected' : 'reconnecting';
  };
  nextSource.onmessage = (event: MessageEvent<string>) => {
    liveState.lastEventAt = new Date().toISOString();
    let parsed: BusEvent;
    try {
      parsed = JSON.parse(event.data) as BusEvent;
    } catch {
      return;
    }
    if (!parsed || typeof parsed.type !== 'string') return;
    handleEvent(parsed);
  };
}

function scheduleAiRefresh(delay = 150): void {
  if (aiTimer !== null) window.clearTimeout(aiTimer);
  aiTimer = window.setTimeout(() => {
    aiTimer = null;
    void refreshAiRequests();
  }, delay);
}

function scheduleApprovalRefresh(delay = 150): void {
  if (approvalTimer !== null) window.clearTimeout(approvalTimer);
  approvalTimer = window.setTimeout(() => {
    approvalTimer = null;
    void refreshApprovals();
  }, delay);
}

export async function refreshAiRequests(): Promise<void> {
  try {
    const [pending, processing] = await Promise.all([
      api.listAiRequests({ status: 'pending', limit: 50 }),
      api.listAiRequests({ status: 'processing', limit: 50 }),
    ]);
    const merged = [...pending.items, ...processing.items];
    liveState.aiRequestsPending = merged.sort((a, b) => a.created_at.localeCompare(b.created_at));
  } catch {
    // 离线 / 启动中忽略，保留上一次数据
  }
}

export async function refreshApprovals(): Promise<boolean> {
  try {
    const response = await api.listPendingApprovals('pending');
    liveState.approvals = response.items;
    if (liveState.approvalDialogOpen) {
      if (liveState.approvals.length === 0) {
        liveState.approvalDialogOpen = false;
        liveState.focusedApprovalId = null;
      } else if (
        liveState.focusedApprovalId === null ||
        !liveState.approvals.some((item) => item.id === liveState.focusedApprovalId)
      ) {
        liveState.focusedApprovalId = liveState.approvals[0]?.id ?? null;
      }
    }
    return true;
  } catch {
    return false;
  }
}

export async function refreshBadges(): Promise<void> {
  await Promise.all([refreshAiRequests(), refreshApprovals()]);
}

export function openApprovalDialog(approvalId?: string): void {
  liveState.approvalDialogOpen = true;
  liveState.focusedApprovalId = approvalId ?? liveState.approvals[0]?.id ?? null;
  void refreshApprovals().then((ok) => {
    if (ok && liveState.focusedApprovalId === null) {
      liveState.focusedApprovalId = liveState.approvals[0]?.id ?? null;
    }
  });
}

export function closeApprovalDialog(): void {
  liveState.approvalDialogOpen = false;
  liveState.focusedApprovalId = null;
}

export async function resolveApproval(id: string, decision: 'approve' | 'reject'): Promise<void> {
  try {
    if (decision === 'approve') {
      const result = await api.approvePendingApproval(id);
      toast.success(
        result.created_minor ? '已批准并新建细类' : '已批准（复用同名已有细类）',
        result.created_minor ? result.minor.name : `${result.minor.name} · 未重复创建`,
      );
    } else {
      const approval = await api.rejectPendingApproval(id);
      toast.info('已驳回细类申请', approval.proposed_name);
    }
    await refreshApprovals();
    await loadKnowledge(true);
  } catch (error) {
    toast.error('处理细类申请失败', errorMessage(error));
  }
}

function handlePendingEvent(payload: { action?: string; approval?: PendingTagApproval }): void {
  const approval = payload.approval;
  if (!approval) return;
  if (payload.action === 'created') {
    liveState.approvalDialogOpen = true;
    liveState.focusedApprovalId = approval.id;
    scheduleApprovalRefresh();
  } else if (payload.action === 'approved' || payload.action === 'rejected') {
    if (liveState.focusedApprovalId === approval.id) {
      liveState.approvalDialogOpen = false;
      liveState.focusedApprovalId = null;
    }
    scheduleApprovalRefresh();
  }
}

function routerNavigate(target: string): void {
  if (!routerRef) return;
  void routerRef.push(target).catch(() => {
    // 忽略重复导航
  });
}

function handleUiNavigate(payload: { page?: UiPage; question_id?: string | null }): void {
  if (!payload.page) return;
  const pageRoute: Record<string, string> = {
    manage: '/',
    browse: '/',
    practice: '/practice',
    compose: '/compose',
    recycle: '/recycle',
    tags: '/tags',
    data: '/data',
    mcp: '/mcp-manage',
  };
  if (payload.page === 'browse') {
    const targetId = payload.question_id || uiStore.lastQuestionId;
    routerNavigate(targetId ? `/questions/${encodeURIComponent(targetId)}` : '/');
    return;
  }
  routerNavigate(pageRoute[payload.page] ?? '/');
}

function handleEvent(event: BusEvent): void {
  switch (event.type) {
    case 'system:connected': {
      liveState.status = 'connected';
      if (liveState.shutdownRequested) {
        liveState.shutdownRequested = false;
      }
      if (connectedOnce) liveState.dataRevision += 1;
      connectedOnce = true;
      void refreshBadges();
      void loadKnowledge(true);
      break;
    }
    case 'system:shutdown': {
      liveState.status = 'disconnected';
      liveState.shutdownRequested = true;
      toast.warn('MistakeBook 正在退出', '后端已停止服务，可关闭此页面');
      break;
    }
    case 'system:restored': {
      liveState.dataRevision += 1;
      void refreshBadges();
      void loadKnowledge(true);
      break;
    }
    case 'ui:navigate': {
      handleUiNavigate((event.payload ?? {}) as { page?: UiPage; question_id?: string | null });
      break;
    }
    case 'ui:apply-filters': {
      const payload = (event.payload ?? {}) as { filters?: Record<string, unknown> };
      applyUiFilters(payload.filters ?? {});
      routerNavigate('/');
      toast.info('已收到 AI 筛选指令', '已跳转到搜索与管理页并填入筛选条件');
      break;
    }
    case 'ui:load-practice-queue': {
      const payload = (event.payload ?? {}) as { question_ids?: string[] };
      const ids = Array.isArray(payload.question_ids) ? payload.question_ids : [];
      uiStore.practiceQueue = [...ids];
      routerNavigate('/practice');
      toast.info('已载入做题队列', `${ids.length} 题`);
      break;
    }
    case 'ui:open-question': {
      const payload = (event.payload ?? {}) as {
        question_id?: string;
        expand_key_idea?: boolean | null;
        expand_standard_answer?: boolean | null;
      };
      if (!payload.question_id) break;
      const query: Record<string, string> = {};
      if (typeof payload.expand_key_idea === 'boolean') {
        query.expandKeyIdea = payload.expand_key_idea ? '1' : '0';
      }
      if (typeof payload.expand_standard_answer === 'boolean') {
        query.expandStandardAnswer = payload.expand_standard_answer ? '1' : '0';
      }
      if (routerRef) {
        void routerRef
          .push({ path: `/questions/${encodeURIComponent(payload.question_id)}`, query })
          .catch(() => {});
      }
      break;
    }
    case 'ui:trigger-export-view': {
      const payload = (event.payload ?? {}) as { question_ids?: string[] };
      const ids = Array.isArray(payload.question_ids) ? payload.question_ids : [];
      uiStore.composeIds = [...ids];
      routerNavigate('/compose');
      toast.info('已送入组卷篮', `${ids.length} 题`);
      break;
    }
    case 'ai-request:created':
    case 'ai-request:updated': {
      const payload = (event.payload ?? {}) as AiRequestEventPayload;
      liveState.lastAiRequestEvent = payload;
      if (event.type === 'ai-request:updated' && payload.request?.status === 'answered') {
        toast.success(
          'AI 已回复求助请求',
          `题目 ${payload.request.question_id.slice(0, 8)}… · 可在做题确认卡查看批改建议`,
        );
      }
      scheduleAiRefresh();
      break;
    }
    case 'tags:pending': {
      handlePendingEvent((event.payload ?? {}) as { action?: string; approval?: PendingTagApproval });
      break;
    }
    case 'tags:updated': {
      void loadKnowledge(true);
      break;
    }
    case 'data:changed': {
      liveState.dataRevision += 1;
      const payload = (event.payload ?? {}) as { entity?: string; action?: string };
      if (payload.entity === 'question' && payload.action === 'attempt_recorded') {
        scheduleAiRefresh();
      }
      break;
    }
    default:
      break;
  }
}
