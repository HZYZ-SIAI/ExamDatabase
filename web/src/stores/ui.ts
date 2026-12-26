import { reactive } from 'vue';

/** 阶段 4 做题 / 组卷页面的共享输入队列（当前由 SSE ui_load_practice_queue / ui_trigger_export_view 写入） */
export const uiStore = reactive({
  practiceQueue: [] as string[],
  composeIds: [] as string[],
  lastQuestionId: null as string | null,
});

export function setPracticeQueue(ids: string[]): void {
  uiStore.practiceQueue = [...ids];
}

export function setComposeIds(ids: string[]): void {
  uiStore.composeIds = [...ids];
}
