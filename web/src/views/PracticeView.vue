<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import type { HelpActionType } from '@shared/constants';
import { rizui_button, rizui_infobox, rizui_text } from 'riz-ui';
import { api, getAssetText } from '@/api/client';
import type { AiRequestRecord, AttemptLog, DraftPageRef, QuestionDetail } from '@/api/types';
import DrawingCanvas from '@/components/DrawingCanvas.vue';
import MathMarkdown from '@/components/MathMarkdown.vue';
import PracticeToolbar from '@/components/PracticeToolbar.vue';
import QuestionContent from '@/components/QuestionContent.vue';
import { liveState, type AiRequestEventPayload } from '@/stores/events';
import { toast } from '@/stores/toasts';
import { uiStore } from '@/stores/ui';
import {
  canvasToPngBlob,
  createStrokesCanvas,
  DEFAULT_ANNOTATION_COLOR,
  DEFAULT_HIGHLIGHTER_COLOR,
  DEFAULT_TOOL_SIZES,
  parseStrokeDoc,
  serializeStrokeDoc,
  type Stroke,
  type StrokeTool,
} from '@/utils/drawing';
import { blobToDataUrl, utf8ToBase64 } from '@/utils/encoding';
import {
  errorMessage,
  formatDateTime,
  formatMastery,
  helpActionLabel,
  helpStatusLabel,
} from '@/utils/format';

interface DraftPageState {
  pageIndex: number;
  strokes: Stroke[];
  redo: Stroke[];
  jsonAssetId: string | null;
}

interface ActiveResult {
  attempt_log: AttemptLog | null;
  applied_score_delta: number | null;
  score_delta: number | null;
  hint_used: boolean;
  rule_adjusted: boolean;
  mastery_score: number | null;
  attempt_count: number | null;
}

interface SavedSessionState {
  annotationJsonAssetId?: string | null;
  draftPages?: Array<{ pageIndex: number; jsonAssetId?: string | null }>;
}

interface PreparedMaterials {
  annotation_png_asset_id: string;
  annotation_json_asset_id: string | null;
  draft_pages: DraftPageRef[];
}

const SESSION_PREFIX = 'mistakebook:practice:';
const DEFAULT_DRAFT_SIZE = { width: 800, height: 1000 };

const ACTION_BUTTONS: Array<{
  id: HelpActionType;
  label: string;
  icon: string;
  primary: boolean;
}> = [
  { id: 'no_idea', label: '没思路', icon: 'fa-solid fa-lightbulb', primary: false },
  { id: 'stuck', label: '卡住了', icon: 'fa-solid fa-circle-question', primary: false },
  { id: 'submit', label: '提交', icon: 'fa-solid fa-paper-plane', primary: true },
];

const ACTION_HINTS: Record<HelpActionType, string> = {
  no_idea: '打包当前题干与已有草稿，请求破题方向（AI 不泄露答案）',
  stuck: '打包当前叠加批注与全部非空草稿纸，请求定位卡点与下一步',
  submit: '打包完整作答与草稿，请求批改、错因归类与掌握度增量建议',
};

const router = useRouter();

// ── 队列与题目 ───────────────────────────────────────────────────────────
const currentIndex = ref(0);
const currentId = computed(() => uiStore.practiceQueue[currentIndex.value] ?? null);
const queueTotal = computed(() => uiStore.practiceQueue.length);
const question = ref<QuestionDetail | null>(null);
const loading = ref(false);
const loadError = ref('');
let loadSeq = 0;

// ── 题干叠加批注层 ───────────────────────────────────────────────────────
const annotationStrokes = ref<Stroke[]>([]);
const annotationRedo = ref<Stroke[]>([]);
const annotationJsonAssetId = ref<string | null>(null);
const annotationTool = ref<StrokeTool>('pen');
const annotationColor = ref<string>(DEFAULT_ANNOTATION_COLOR);
const annotationSize = ref<number>(DEFAULT_TOOL_SIZES.pen);
const annotationStylusOnly = ref(false);

// ── 草稿纸（多页） ───────────────────────────────────────────────────────
const draftOpen = ref(false);
const draftPages = ref<DraftPageState[]>([
  { pageIndex: 0, strokes: [], redo: [], jsonAssetId: null },
]);
const activeDraftPageIndex = ref(0);
const draftTool = ref<StrokeTool>('pen');
const draftColor = ref<string>(DEFAULT_ANNOTATION_COLOR);
const draftSize = ref<number>(DEFAULT_TOOL_SIZES.pen);
const draftStylusOnly = ref(false);
const lastDraftSize = ref({ ...DEFAULT_DRAFT_SIZE });

const activeDraftPage = computed<DraftPageState | null>(
  () =>
    draftPages.value.find((page) => page.pageIndex === activeDraftPageIndex.value) ??
    draftPages.value[0] ??
    null,
);

// ── DOM refs ─────────────────────────────────────────────────────────────
const questionStageRef = ref<HTMLElement | null>(null);
const questionRenderRef = ref<HTMLElement | null>(null);
const draftSurfaceRef = ref<HTMLElement | null>(null);

// ── 求助请求状态 ─────────────────────────────────────────────────────────
const activeRequest = ref<AiRequestRecord | null>(null);
const activeResult = ref<ActiveResult | null>(null);
const userNote = ref('');
const supplementNote = ref('');
const actionBusy = ref<HelpActionType | null>(null);
const cancelBusy = ref(false);
const noteBusy = ref(false);
const masteryInput = ref(0);
const masterySaving = ref(false);

const activeStatus = computed(() => activeRequest.value?.status ?? '');
const isWaiting = computed(() => activeStatus.value === 'pending' || activeStatus.value === 'processing');
const actionDisabled = computed(
  () =>
    actionBusy.value !== null ||
    (activeRequest.value !== null &&
      (activeRequest.value.status === 'pending' || activeRequest.value.status === 'processing')),
);

// ── 自动保存 / 本地会话引用 ─────────────────────────────────────────────
const hydrating = ref(false);
let saveAnnotationTimer: number | null = null;
let saveDraftTimer: number | null = null;
let pollTimer: number | null = null;

function shortId(id: string): string {
  return id.slice(0, 8);
}

function clampPositive(value: number, fallback: number): number {
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function stopAutosaveTimers(): void {
  if (saveAnnotationTimer !== null) {
    window.clearTimeout(saveAnnotationTimer);
    saveAnnotationTimer = null;
  }
  if (saveDraftTimer !== null) {
    window.clearTimeout(saveDraftTimer);
    saveDraftTimer = null;
  }
}

function sessionKey(id: string): string {
  return `${SESSION_PREFIX}${id}`;
}

function persistSession(): void {
  const id = currentId.value;
  if (!id || hydrating.value) return;
  const state: SavedSessionState = {
    annotationJsonAssetId: annotationStrokes.value.length > 0 ? annotationJsonAssetId.value : null,
    draftPages: draftPages.value
      .filter((page) => page.strokes.length > 0 && page.jsonAssetId)
      .map((page) => ({ pageIndex: page.pageIndex, jsonAssetId: page.jsonAssetId })),
  };
  try {
    localStorage.setItem(sessionKey(id), JSON.stringify(state));
  } catch {
    // localStorage 不可用时忽略
  }
}

function patchStoredSession(questionId: string, updater: (state: SavedSessionState) => void): void {
  try {
    const raw = localStorage.getItem(sessionKey(questionId));
    const state: SavedSessionState = raw ? (JSON.parse(raw) as SavedSessionState) : {};
    updater(state);
    localStorage.setItem(sessionKey(questionId), JSON.stringify(state));
  } catch {
    // 忽略
  }
}

async function uploadJsonStrokes(
  kind: 'annotation_json' | 'draft_json',
  strokes: Stroke[],
  filename: string,
): Promise<string | null> {
  if (strokes.length === 0) return null;
  const doc = serializeStrokeDoc(strokes);
  const asset = await api.uploadAsset({
    kind,
    mime_type: 'application/json',
    data_base64: utf8ToBase64(doc),
    filename,
  });
  return asset.id;
}

async function saveAnnotationJson(force = false): Promise<string | null> {
  if (saveAnnotationTimer !== null) {
    window.clearTimeout(saveAnnotationTimer);
    saveAnnotationTimer = null;
  }
  const targetQuestionId = currentId.value;
  const strokes = annotationStrokes.value.slice();
  if (strokes.length === 0) {
    if (targetQuestionId && targetQuestionId === currentId.value) {
      annotationJsonAssetId.value = null;
      persistSession();
    }
    return null;
  }
  try {
    const assetId = await uploadJsonStrokes('annotation_json', strokes, 'annotation.json');
    if (!assetId) return null;
    if (targetQuestionId && targetQuestionId === currentId.value) {
      annotationJsonAssetId.value = assetId;
      persistSession();
    } else if (targetQuestionId) {
      patchStoredSession(targetQuestionId, (state) => {
        state.annotationJsonAssetId = assetId;
      });
    }
    return assetId;
  } catch (error) {
    if (force) throw error;
    return annotationJsonAssetId.value;
  }
}

async function saveDraftPageJson(page: DraftPageState, force = false): Promise<string | null> {
  const targetQuestionId = currentId.value;
  const strokes = page.strokes.slice();
  if (strokes.length === 0) {
    if (targetQuestionId && targetQuestionId === currentId.value) {
      page.jsonAssetId = null;
      persistSession();
    }
    return null;
  }
  try {
    const assetId = await uploadJsonStrokes(
      'draft_json',
      strokes,
      `draft-page-${page.pageIndex + 1}.json`,
    );
    if (!assetId) return null;
    if (targetQuestionId && targetQuestionId === currentId.value) {
      page.jsonAssetId = assetId;
      persistSession();
    } else if (targetQuestionId) {
      patchStoredSession(targetQuestionId, (state) => {
        const pages = Array.isArray(state.draftPages) ? state.draftPages : [];
        const existing = pages.find((item) => item.pageIndex === page.pageIndex);
        if (existing) existing.jsonAssetId = assetId;
        else pages.push({ pageIndex: page.pageIndex, jsonAssetId: assetId });
        state.draftPages = pages;
      });
    }
    return assetId;
  } catch (error) {
    if (force) throw error;
    return page.jsonAssetId;
  }
}

function scheduleAnnotationSave(): void {
  if (hydrating.value) return;
  if (saveAnnotationTimer !== null) window.clearTimeout(saveAnnotationTimer);
  saveAnnotationTimer = window.setTimeout(() => {
    saveAnnotationTimer = null;
    void saveAnnotationJson(false);
  }, 650);
}

function scheduleDraftSave(): void {
  if (hydrating.value) return;
  if (saveDraftTimer !== null) window.clearTimeout(saveDraftTimer);
  saveDraftTimer = window.setTimeout(() => {
    saveDraftTimer = null;
    void (async () => {
      for (const page of draftPages.value) {
        if (page.strokes.length > 0) await saveDraftPageJson(page, false);
        else page.jsonAssetId = null;
      }
      persistSession();
    })();
  }, 650);
}

watch(
  annotationStrokes,
  () => {
    scheduleAnnotationSave();
  },
  { deep: true },
);

watch(
  () => draftPages.value.map((page) => page.strokes),
  () => {
    scheduleDraftSave();
  },
  { deep: true },
);

// ── 恢复 / 重置练习会话 ─────────────────────────────────────────────────
function resetDraftPages(): void {
  draftPages.value = [{ pageIndex: 0, strokes: [], redo: [], jsonAssetId: null }];
  activeDraftPageIndex.value = 0;
}

async function loadJsonStrokes(assetId: string): Promise<Stroke[]> {
  try {
    const text = await getAssetText(assetId);
    return parseStrokeDoc(JSON.parse(text) as unknown);
  } catch {
    return [];
  }
}

async function restoreSessionForQuestion(id: string): Promise<void> {
  hydrating.value = true;
  stopAutosaveTimers();
  annotationStrokes.value = [];
  annotationRedo.value = [];
  annotationJsonAssetId.value = null;
  resetDraftPages();
  draftOpen.value = false;
  try {
    const raw = localStorage.getItem(sessionKey(id));
    if (!raw) return;
    const saved = JSON.parse(raw) as SavedSessionState;
    const annotationAssetId =
      typeof saved.annotationJsonAssetId === 'string' ? saved.annotationJsonAssetId : null;
    if (annotationAssetId) {
      const strokes = await loadJsonStrokes(annotationAssetId);
      if (strokes.length > 0) {
        annotationStrokes.value = strokes;
        annotationRedo.value = [];
        annotationJsonAssetId.value = annotationAssetId;
      }
    }

    const savedPages = Array.isArray(saved.draftPages)
      ? [...saved.draftPages].sort((a, b) => a.pageIndex - b.pageIndex)
      : [];
    const restored: DraftPageState[] = [];
    for (const item of savedPages) {
      if (!item || typeof item.pageIndex !== 'number') continue;
      const jsonAssetId = typeof item.jsonAssetId === 'string' ? item.jsonAssetId : null;
      const strokes = jsonAssetId ? await loadJsonStrokes(jsonAssetId) : [];
      if (strokes.length > 0) {
        restored.push({ pageIndex: item.pageIndex, strokes, redo: [], jsonAssetId });
      }
    }
    if (restored.length > 0) {
      draftPages.value = restored;
      activeDraftPageIndex.value = restored[0]?.pageIndex ?? 0;
      draftOpen.value = true;
      await nextTick();
      measureDraftSurface();
    }
  } catch {
    // 忽略损坏的本地会话引用
  } finally {
    hydrating.value = false;
  }
}

function measureDraftSurface(): void {
  const element = draftSurfaceRef.value;
  if (!element) return;
  const width = Math.floor(element.clientWidth);
  const height = Math.floor(element.clientHeight);
  if (width > 0 && height > 0) {
    lastDraftSize.value = { width, height };
  }
}

function currentDraftSize(): { width: number; height: number } {
  if (draftOpen.value) measureDraftSurface();
  const size = lastDraftSize.value;
  return {
    width: clampPositive(size.width, DEFAULT_DRAFT_SIZE.width),
    height: clampPositive(size.height, DEFAULT_DRAFT_SIZE.height),
  };
}

watch(draftOpen, async (open) => {
  if (open) {
    await nextTick();
    measureDraftSurface();
  } else {
    measureDraftSurface();
  }
});

watch(
  () => loading.value,
  async (isLoading) => {
    if (!isLoading) {
      await nextTick();
      measureDraftSurface();
    }
  },
);

// ── 题目加载 ─────────────────────────────────────────────────────────────
function stopPolling(): void {
  if (pollTimer !== null) {
    window.clearInterval(pollTimer);
    pollTimer = null;
  }
}

function resetActiveRequestState(): void {
  stopPolling();
  activeRequest.value = null;
  activeResult.value = null;
  userNote.value = '';
  supplementNote.value = '';
  actionBusy.value = null;
  cancelBusy.value = false;
  noteBusy.value = false;
  masterySaving.value = false;
}

function clearCanvasState(): void {
  hydrating.value = true;
  stopAutosaveTimers();
  annotationStrokes.value = [];
  annotationRedo.value = [];
  annotationJsonAssetId.value = null;
  resetDraftPages();
  draftOpen.value = false;
  hydrating.value = false;
}

async function loadCurrentQuestion(): Promise<void> {
  loadSeq += 1;
  const seq = loadSeq;
  resetActiveRequestState();
  clearCanvasState();
  question.value = null;
  loadError.value = '';

  const id = currentId.value;
  if (!id) {
    loading.value = false;
    return;
  }

  loading.value = true;
  try {
    const data = await api.getQuestion(id);
    if (seq !== loadSeq) return;
    question.value = data;
    uiStore.lastQuestionId = id;
    masteryInput.value = data.mastery_score;
    await restoreSessionForQuestion(id);
  } catch (error) {
    if (seq !== loadSeq) return;
    loadError.value = errorMessage(error);
    question.value = null;
  } finally {
    if (seq === loadSeq) loading.value = false;
  }
}

watch(
  () => uiStore.practiceQueue.join('|'),
  () => {
    if (currentIndex.value !== 0) {
      currentIndex.value = 0;
    } else {
      void loadCurrentQuestion();
    }
  },
  { immediate: true },
);

watch(currentIndex, () => {
  void loadCurrentQuestion();
});

// ── 工具切换与撤销 / 重做 / 清空 ────────────────────────────────────────
function setAnnotationTool(tool: StrokeTool): void {
  annotationTool.value = tool;
  annotationSize.value = DEFAULT_TOOL_SIZES[tool];
  if (tool === 'highlighter' && annotationColor.value === DEFAULT_ANNOTATION_COLOR) {
    annotationColor.value = DEFAULT_HIGHLIGHTER_COLOR;
  }
  if (tool === 'pen' && annotationColor.value === DEFAULT_HIGHLIGHTER_COLOR) {
    annotationColor.value = DEFAULT_ANNOTATION_COLOR;
  }
}

function setDraftTool(tool: StrokeTool): void {
  draftTool.value = tool;
  draftSize.value = DEFAULT_TOOL_SIZES[tool];
  if (tool === 'highlighter' && draftColor.value === DEFAULT_ANNOTATION_COLOR) {
    draftColor.value = DEFAULT_HIGHLIGHTER_COLOR;
  }
  if (tool === 'pen' && draftColor.value === DEFAULT_HIGHLIGHTER_COLOR) {
    draftColor.value = DEFAULT_ANNOTATION_COLOR;
  }
}

function addAnnotationStroke(stroke: Stroke): void {
  annotationStrokes.value = [...annotationStrokes.value, stroke];
  annotationRedo.value = [];
}

function undoAnnotation(): void {
  const current = annotationStrokes.value;
  if (current.length === 0) return;
  const last = current[current.length - 1]!;
  annotationStrokes.value = current.slice(0, -1);
  annotationRedo.value = [...annotationRedo.value, last];
}

function redoAnnotation(): void {
  const redo = annotationRedo.value;
  if (redo.length === 0) return;
  const last = redo[redo.length - 1]!;
  annotationRedo.value = redo.slice(0, -1);
  annotationStrokes.value = [...annotationStrokes.value, last];
}

function clearAnnotation(): void {
  annotationStrokes.value = [];
  annotationRedo.value = [];
  annotationJsonAssetId.value = null;
  persistSession();
}

function addDraftStroke(stroke: Stroke): void {
  const page = activeDraftPage.value;
  if (!page) return;
  page.strokes = [...page.strokes, stroke];
  page.redo = [];
}

function undoDraft(): void {
  const page = activeDraftPage.value;
  if (!page || page.strokes.length === 0) return;
  const last = page.strokes[page.strokes.length - 1]!;
  page.strokes = page.strokes.slice(0, -1);
  page.redo = [...page.redo, last];
}

function redoDraft(): void {
  const page = activeDraftPage.value;
  if (!page || page.redo.length === 0) return;
  const last = page.redo[page.redo.length - 1]!;
  page.redo = page.redo.slice(0, -1);
  page.strokes = [...page.strokes, last];
}

function clearDraftPage(): void {
  const page = activeDraftPage.value;
  if (!page) return;
  page.strokes = [];
  page.redo = [];
  page.jsonAssetId = null;
  persistSession();
}

function addDraftPage(): void {
  const nextIndex = draftPages.value.reduce((max, page) => Math.max(max, page.pageIndex), -1) + 1;
  draftPages.value = [
    ...draftPages.value,
    { pageIndex: nextIndex, strokes: [], redo: [], jsonAssetId: null },
  ];
  activeDraftPageIndex.value = nextIndex;
  draftOpen.value = true;
}

function switchDraftPage(pageIndex: number): void {
  activeDraftPageIndex.value = pageIndex;
}

function toggleDraftOpen(): void {
  draftOpen.value = !draftOpen.value;
}

// ── 批注合成图 / 草稿 PNG / 材料打包 ────────────────────────────────────
async function uploadBlobAsset(
  kind: 'annotation_png' | 'draft_png',
  blob: Blob,
  filename: string,
): Promise<string> {
  const dataUrl = await blobToDataUrl(blob);
  const asset = await api.uploadAsset({ kind, mime_type: 'image/png', data_base64: dataUrl, filename });
  return asset.id;
}

async function buildAnnotationComposite(): Promise<Blob> {
  const stage = questionStageRef.value;
  const renderNode = questionRenderRef.value;
  if (!stage || !renderNode) throw new Error('题目内容尚未渲染完成，无法生成批注合成图');

  const cssWidth = Math.max(1, Math.floor(stage.clientWidth));
  const cssHeight = Math.max(1, Math.floor(stage.clientHeight));

  let baseCanvas: HTMLCanvasElement | null = null;
  try {
    const { toCanvas } = await import('html-to-image');
    baseCanvas = await toCanvas(renderNode, {
      pixelRatio: 2,
      backgroundColor: '#ffffff',
      cacheBust: false,
    });
  } catch {
    baseCanvas = null;
  }

  if (!baseCanvas) {
    baseCanvas = document.createElement('canvas');
    baseCanvas.width = Math.max(1, cssWidth * 2);
    baseCanvas.height = Math.max(1, cssHeight * 2);
    const fallbackCtx = baseCanvas.getContext('2d');
    if (fallbackCtx) {
      fallbackCtx.fillStyle = '#ffffff';
      fallbackCtx.fillRect(0, 0, baseCanvas.width, baseCanvas.height);
    }
  }

  const overlayCanvas = createStrokesCanvas(annotationStrokes.value, cssWidth, cssHeight, 2, 'none');
  const output = document.createElement('canvas');
  output.width = baseCanvas.width;
  output.height = baseCanvas.height;
  const outputCtx = output.getContext('2d');
  if (!outputCtx) throw new Error('浏览器不支持 Canvas 2D');
  outputCtx.drawImage(baseCanvas, 0, 0, output.width, output.height);
  outputCtx.drawImage(overlayCanvas, 0, 0, output.width, output.height);
  return canvasToPngBlob(output);
}

async function prepareMaterials(): Promise<PreparedMaterials> {
  const currentQuestion = question.value;
  if (!currentQuestion) throw new Error('题目尚未加载');
  const ensureSameQuestion = (): void => {
    if (currentId.value !== currentQuestion.id) {
      throw new Error('题目已切换，已取消本次打包');
    }
  };
  stopAutosaveTimers();

  ensureSameQuestion();
  const annotationJsonId = await saveAnnotationJson(true);
  ensureSameQuestion();
  const annotationBlob = await buildAnnotationComposite();
  ensureSameQuestion();
  const annotationPngId = await uploadBlobAsset(
    'annotation_png',
    annotationBlob,
    `annotation-${shortId(currentQuestion.id)}.png`,
  );

  const draftPagesPayload: DraftPageRef[] = [];
  const draftSize = currentDraftSize();
  const sortedPages = [...draftPages.value].sort((a, b) => a.pageIndex - b.pageIndex);
  for (const page of sortedPages) {
    if (page.strokes.length === 0) continue;
    ensureSameQuestion();
    const jsonId = await saveDraftPageJson(page, true);
    ensureSameQuestion();
    const pngCanvas = createStrokesCanvas(page.strokes, draftSize.width, draftSize.height, 2, 'paper');
    const pngBlob = await canvasToPngBlob(pngCanvas);
    ensureSameQuestion();
    const pngId = await uploadBlobAsset(
      'draft_png',
      pngBlob,
      `draft-${shortId(currentQuestion.id)}-p${page.pageIndex + 1}.png`,
    );
    draftPagesPayload.push({
      page_index: page.pageIndex,
      json_asset_id: jsonId,
      png_asset_id: pngId,
    });
  }

  return {
    annotation_png_asset_id: annotationPngId,
    annotation_json_asset_id: annotationJsonId,
    draft_pages: draftPagesPayload,
  };
}

// ── 三按钮求助 / 状态轮询 / 回复处理 ───────────────────────────────────
async function sendAction(action: HelpActionType): Promise<void> {
  const targetQuestion = question.value;
  if (!targetQuestion || actionDisabled.value) return;
  actionBusy.value = action;
  try {
    const materials = await prepareMaterials();
    if (currentId.value !== targetQuestion.id) return;
    const record = await api.createAiRequest({
      question_id: targetQuestion.id,
      action_type: action,
      user_note: userNote.value.trim() ? userNote.value.trim() : null,
      annotation_png_asset_id: materials.annotation_png_asset_id,
      annotation_json_asset_id: materials.annotation_json_asset_id,
      draft_pages: materials.draft_pages,
    });
    if (currentId.value !== targetQuestion.id) return;
    activeRequest.value = record;
    activeResult.value = null;
    masteryInput.value = targetQuestion.mastery_score;
    supplementNote.value = '';
    startPolling();
    toast.info(`已发送「${helpActionLabel(action)}」`, '材料已上传，等待 AI 接单…');
  } catch (error) {
    toast.error('发送求助失败', errorMessage(error));
  } finally {
    actionBusy.value = null;
  }
}

function startPolling(): void {
  stopPolling();
  pollTimer = window.setInterval(() => {
    void pollActiveRequest();
  }, 2500);
}

async function pollActiveRequest(): Promise<void> {
  const current = activeRequest.value;
  if (!current) {
    stopPolling();
    return;
  }
  if (current.status !== 'pending' && current.status !== 'processing') {
    stopPolling();
    return;
  }
  try {
    const latest = await api.getAiRequest(current.id);
    if (activeRequest.value?.id !== latest.id) return;
    if (latest.status === 'answered') {
      await handleAnswered(latest, {});
    } else {
      activeRequest.value = latest;
      if (latest.status !== 'pending' && latest.status !== 'processing') stopPolling();
    }
  } catch {
    // 轮询失败忽略，下一轮重试；SSE 仍会实时推送
  }
}

async function handleAnswered(
  record: AiRequestRecord,
  extras: Partial<AiRequestEventPayload>,
): Promise<void> {
  if (activeRequest.value && activeRequest.value.id !== record.id) return;
  activeRequest.value = record;
  stopPolling();

  const result: ActiveResult = {
    attempt_log: extras.attempt_log ?? null,
    applied_score_delta: extras.applied_score_delta ?? null,
    score_delta: extras.score_delta ?? record.suggested_score_delta,
    hint_used: extras.hint_used ?? false,
    rule_adjusted: extras.rule_adjusted ?? false,
    mastery_score: extras.mastery_score ?? null,
    attempt_count: extras.attempt_count ?? null,
  };

  if (record.action_type === 'submit') {
    const needsFetch = !result.attempt_log || result.mastery_score === null;
    if (needsFetch) {
      try {
        const fresh = await api.getQuestion(record.question_id);
        if (question.value?.id === fresh.id) question.value = fresh;
        const log = record.attempt_log_id
          ? fresh.attempt_logs.find((item) => item.id === record.attempt_log_id) ?? null
          : fresh.attempt_logs[fresh.attempt_logs.length - 1] ?? null;
        if (log) {
          result.attempt_log = log;
          result.score_delta = log.score_delta;
          result.applied_score_delta = log.applied_score_delta;
          result.hint_used = log.button_history.some(
            (action) => action === 'no_idea' || action === 'stuck',
          );
          result.rule_adjusted = log.score_delta !== log.applied_score_delta;
        }
        result.mastery_score = fresh.mastery_score;
        result.attempt_count = fresh.attempt_count;
      } catch {
        // 忽略刷新失败
      }
    } else if (question.value) {
      const currentQuestion = question.value;
      const log = result.attempt_log;
      if (log && !currentQuestion.attempt_logs.some((item) => item.id === log.id)) {
        currentQuestion.attempt_logs = [...currentQuestion.attempt_logs, log];
      }
      if (result.mastery_score !== null) currentQuestion.mastery_score = result.mastery_score;
      if (result.attempt_count !== null) currentQuestion.attempt_count = result.attempt_count;
      if (record.suggested_error_type) currentQuestion.error_type = record.suggested_error_type;
      currentQuestion.last_practiced_at = record.answered_at ?? record.updated_at;
    }
  }

  activeResult.value = result;
  masteryInput.value = result.mastery_score ?? question.value?.mastery_score ?? 0;
}

watch(
  () => liveState.lastAiRequestEvent,
  (event) => {
    if (!event?.request) return;
    const current = activeRequest.value;
    if (!current || current.id !== event.request.id) return;
    if (event.request.status === 'answered') {
      void handleAnswered(event.request, event);
    } else {
      activeRequest.value = event.request;
      if (event.request.status !== 'pending' && event.request.status !== 'processing') {
        stopPolling();
      }
    }
  },
);

async function cancelActive(): Promise<void> {
  const current = activeRequest.value;
  if (!current || cancelBusy.value) return;
  cancelBusy.value = true;
  try {
    const updated = await api.cancelAiRequest(current.id);
    activeRequest.value = updated;
    stopPolling();
    toast.info('已取消求助请求');
  } catch (error) {
    toast.error('取消失败', errorMessage(error));
  } finally {
    cancelBusy.value = false;
  }
}

async function sendSupplement(): Promise<void> {
  const current = activeRequest.value;
  const note = supplementNote.value.trim();
  if (!current || !note || noteBusy.value) return;
  noteBusy.value = true;
  try {
    const updated = await api.appendAiRequestNote(current.id, note);
    activeRequest.value = updated;
    supplementNote.value = '';
    toast.success('补充留言已发送');
  } catch (error) {
    toast.error('补充留言失败', errorMessage(error));
  } finally {
    noteBusy.value = false;
  }
}

function onMasteryInput(event: Event): void {
  const numeric = Number((event.target as HTMLInputElement).value);
  masteryInput.value = Number.isFinite(numeric) ? numeric : 0;
}

async function applyMastery(): Promise<void> {
  const currentQuestion = question.value;
  if (!currentQuestion || masterySaving.value) return;
  const value = Number(masteryInput.value);
  if (!Number.isFinite(value)) {
    toast.warn('掌握度必须是数字');
    return;
  }
  masterySaving.value = true;
  try {
    const updated = await api.updateQuestion(currentQuestion.id, { mastery_score: value });
    question.value = updated;
    masteryInput.value = updated.mastery_score;
    if (activeResult.value) {
      activeResult.value = { ...activeResult.value, mastery_score: updated.mastery_score };
    }
    toast.success('掌握度已更新', formatMastery(updated.mastery_score));
  } catch (error) {
    toast.error('更新掌握度失败', errorMessage(error));
  } finally {
    masterySaving.value = false;
  }
}

function continueEditing(): void {
  activeRequest.value = null;
  activeResult.value = null;
  stopPolling();
}

function finishRound(): void {
  const id = currentId.value;
  clearCanvasState();
  activeRequest.value = null;
  activeResult.value = null;
  userNote.value = '';
  supplementNote.value = '';
  stopPolling();
  if (id) {
    try {
      localStorage.removeItem(sessionKey(id));
    } catch {
      // 忽略
    }
    void api
      .getQuestion(id)
      .then((fresh) => {
        if (question.value?.id === fresh.id) {
          question.value = fresh;
          masteryInput.value = fresh.mastery_score;
        }
      })
      .catch(() => {});
  }
  toast.info('已清空画布，可开始新一轮练习', 'AI 批改留档已保存在题目历史中');
}

function historyText(history: readonly string[]): string {
  return history.length > 0 ? history.map((action) => helpActionLabel(action)).join(' → ') : '—';
}

// ── 队列导航与离开页面 ───────────────────────────────────────────────────
function goQueue(delta: number): void {
  const next = currentIndex.value + delta;
  if (next < 0 || next >= uiStore.practiceQueue.length) return;
  currentIndex.value = next;
}

function goBack(): void {
  void router.push('/');
}

function openBrowse(): void {
  if (!currentId.value) return;
  void router.push(`/questions/${encodeURIComponent(currentId.value)}`);
}

onBeforeUnmount(() => {
  stopAutosaveTimers();
  stopPolling();
  if (annotationStrokes.value.length > 0) void saveAnnotationJson(false);
  for (const page of draftPages.value) {
    if (page.strokes.length > 0) void saveDraftPageJson(page, false);
  }
});
</script>

<template>
  <div>
    <div class="page-head">
      <div>
        <h1><i class="fa-solid fa-pen-to-square"></i> 做题模式</h1>
        <p>题干叠加批注层（perfect-freehand）+ 可叠加多页草稿纸 + 三按钮渐进求助；AI 回复通过 SSE 实时回显。</p>
      </div>
      <div v-if="question" class="page-head-actions">
        <rizui_button text="返回搜索" l-icon="fa-solid fa-arrow-left" @click="goBack" />
        <rizui_button text="浏览本题" l-icon="fa-solid fa-eye" @click="openBrowse" />
        <rizui_button
          :text="draftOpen ? '收起草稿纸' : '打开草稿纸'"
          l-icon="fa-solid fa-pen-ruler"
          :primary="draftOpen"
          @click="toggleDraftOpen"
        />
        <rizui_button
          text="上一题"
          l-icon="fa-solid fa-chevron-left"
          :disabled="currentIndex <= 0"
          @click="goQueue(-1)"
        />
        <rizui_button
          text="下一题"
          r-icon="fa-solid fa-chevron-right"
          :disabled="currentIndex >= queueTotal - 1"
          @click="goQueue(1)"
        />
      </div>
      <div v-else class="page-head-actions">
        <rizui_button text="返回搜索" l-icon="fa-solid fa-arrow-left" @click="goBack" />
      </div>
    </div>

    <div v-if="queueTotal === 0" class="mb-panel mb-empty">
      <i class="fa-solid fa-inbox"></i>
      <strong>做题队列为空</strong>
      <span>
        在「搜索与管理」或「浏览错题」点击「开始做题」，或由 AI 通过 MCP ui_load_practice_queue 载入题目。
      </span>
      <div style="margin-top: 12px">
        <rizui_button
          text="去搜索错题"
          l-icon="fa-solid fa-magnifying-glass"
          primary
          @click="goBack"
        />
      </div>
    </div>

    <rizui_infobox v-if="loadError" type="error" :text="`加载题目失败：${loadError}`" />
    <div v-if="loading" class="mb-panel mb-muted">
      <i class="fa-solid fa-spinner fa-spin"></i> 正在载入题目与练习会话…
    </div>

    <div v-if="question && !loading" class="practice-workspace" :class="{ 'has-draft': draftOpen }">
      <div>
        <div class="practice-card">
          <div class="browse-meta" style="margin-bottom: 10px">
            <span class="mb-chip is-subject">{{ question.subject }}</span>
            <span class="mb-chip is-type">{{ question.question_type }}</span>
            <span
              v-if="question.error_type"
              class="mb-chip is-error"
              :class="{ 'is-better': question.error_type === '没错但是有更好的解法' }"
            >
              {{ question.error_type }}
            </span>
            <span class="mb-chip is-mastery">掌握度 {{ formatMastery(question.mastery_score) }}</span>
            <span class="mb-chip is-plain">已练 {{ question.attempt_count }} 次</span>
            <span v-if="question.source" class="mb-chip is-plain">{{ question.source }}</span>
            <span class="mb-muted" style="margin-left: auto">
              第 {{ currentIndex + 1 }} / {{ queueTotal }} 题
            </span>
          </div>

          <PracticeToolbar
            :tool="annotationTool"
            :color="annotationColor"
            :size="annotationSize"
            :stylus-only="annotationStylusOnly"
            :can-undo="annotationStrokes.length > 0"
            :can-redo="annotationRedo.length > 0"
            :has-strokes="annotationStrokes.length > 0"
            @update:tool="setAnnotationTool"
            @update:color="annotationColor = $event"
            @update:size="annotationSize = $event"
            @update:stylusOnly="annotationStylusOnly = $event"
            @undo="undoAnnotation"
            @redo="redoAnnotation"
            @clear="clearAnnotation"
          />

          <div ref="questionStageRef" class="practice-question-stage">
            <div ref="questionRenderRef" class="practice-question-render">
              <QuestionContent
                :md="question.content_md"
                :svg="question.content_svg"
                :images="question.content_images"
              />
            </div>
            <DrawingCanvas
              class="practice-annotation-canvas"
              :strokes="annotationStrokes"
              :tool="annotationTool"
              :color="annotationColor"
              :size="annotationSize"
              :stylus-only="annotationStylusOnly"
              @stroke="addAnnotationStroke"
            />
          </div>
          <div class="mb-field-hint" style="margin-top: 8px">
            <i class="fa-solid fa-circle-info"></i>
            透明批注层直接覆盖在题干（文字 / 公式 / SVG / 位图）之上；笔迹实时以矢量 JSON 存入
            assets（防抖自动保存），并用本机 localStorage 记录引用，下次继续编辑自动恢复。
          </div>
        </div>

        <div class="practice-card practice-help-panel">
          <div class="mb-section-title">
            <i class="fa-solid fa-wand-magic-sparkles"></i> AI 渐进求助（三按钮）
          </div>
          <p class="mb-muted" style="margin: 0">
            点击按钮时会把「题干叠加批注合成图（含原题 / 公式 / SVG / 位图）」与全部非空草稿纸 PNG +
            矢量 JSON 打包上传并关联进 ai_requests；AI 通过 MCP 长轮询或定时轮询接单并回写。
          </p>

          <div class="help-actions-row">
            <rizui_button
              v-for="button in ACTION_BUTTONS"
              :key="button.id"
              :text="actionBusy === button.id ? `${button.label}（打包上传中…）` : button.label"
              :l-icon="button.icon"
              :primary="button.primary"
              :disabled="actionDisabled"
              :title="ACTION_HINTS[button.id]"
              @click="sendAction(button.id)"
            />
            <span v-if="actionBusy" class="mb-muted">
              <i class="fa-solid fa-spinner fa-spin"></i> 正在合成批注图 / 上传草稿快照…
            </span>
          </div>

          <div class="mb-field">
            <label class="mb-field-label"><i class="fa-solid fa-comment"></i> 随按钮提交的留言（可选）</label>
            <rizui_text
              v-model="userNote"
              plaintext
              placeholder="例如：我先用导数判断单调性，第二步对参数分类讨论时不确定…"
            />
          </div>

          <div v-if="activeRequest" class="help-status-card">
            <div class="help-status-head">
              <span class="mb-chip" :class="`is-status-${activeRequest.status}`">
                {{ helpStatusLabel(activeRequest.status) }}
              </span>
              <span class="mb-chip is-plain">{{ helpActionLabel(activeRequest.action_type) }}</span>
              <span class="mb-muted">发起：{{ formatDateTime(activeRequest.created_at) }}</span>
              <span class="mb-muted">ID：{{ shortId(activeRequest.id) }}…</span>
            </div>

            <div v-if="isWaiting" class="mb-row">
              <i class="fa-solid fa-spinner fa-spin"></i>
              <span>
                {{
                  activeRequest.status === 'pending'
                    ? '等待 AI 接单…（可补充留言或手动取消；亦会推送至 AI 的定时轮询列表）'
                    : 'AI 正在批改（processing）…'
                }}
              </span>
            </div>

            <div v-if="isWaiting" class="mb-divider"></div>
            <div v-if="isWaiting" class="mb-row" style="align-items: flex-end">
              <div class="mb-grow">
                <rizui_text
                  v-model="supplementNote"
                  placeholder="补充留言（追加到本次求助的 user_note）…"
                  @enter="sendSupplement"
                />
              </div>
              <rizui_button
                text="补充留言"
                l-icon="fa-solid fa-comment-dots"
                :disabled="noteBusy || supplementNote.trim() === ''"
                @click="sendSupplement"
              />
              <rizui_button
                text="取消请求"
                l-icon="fa-solid fa-ban"
                danger
                :disabled="cancelBusy"
                @click="cancelActive"
              />
            </div>

            <div v-if="activeRequest.status === 'cancelled' || activeRequest.status === 'expired'" class="mb-muted">
              该求助请求已{{ helpStatusLabel(activeRequest.status) }}，可继续作答或重新点击上方按钮。
            </div>

            <div v-if="activeRequest.user_note" class="mb-muted" style="margin-top: 8px; white-space: pre-wrap">
              本次留言：{{ activeRequest.user_note }}
            </div>

            <template v-if="activeRequest.status === 'answered'">
              <div class="help-reply">
                <div class="help-status-head" style="margin-bottom: 4px">
                  <strong>AI 回复</strong>
                  <span v-if="activeRequest.suggested_error_type" class="mb-chip is-error">
                    建议错因：{{ activeRequest.suggested_error_type }}
                  </span>
                  <span
                    v-if="activeRequest.action_type === 'submit' && activeRequest.suggested_score_delta !== null"
                    class="mb-chip is-mastery"
                  >
                    建议掌握度 +{{ formatMastery(activeRequest.suggested_score_delta) }}
                  </span>
                  <span v-if="activeResult?.attempt_log" class="mb-chip is-mastery">
                    实际生效 +{{ formatMastery(activeResult.attempt_log.applied_score_delta) }}
                  </span>
                  <span class="mb-muted" style="margin-left: auto">
                    回复于 {{ formatDateTime(activeRequest.answered_at) }}
                  </span>
                </div>

                <MathMarkdown v-if="activeRequest.ai_reply_md" :source="activeRequest.ai_reply_md" />
                <div v-else class="mb-muted">（AI 未返回文字内容）</div>

                <rizui_infobox
                  v-if="activeResult?.attempt_log && activeResult.rule_adjusted"
                  type="warn"
                  text="本次会话曾触发「没思路 / 卡住了」点拨：服务端按掌握度规则将 AI 建议的 +1.0 钳制为实际生效 +0.5，并已落入不可覆写的 attempt_logs 留档。"
                />

                <div v-if="activeResult?.attempt_log" class="mb-row" style="margin-top: 8px">
                  <span class="mb-chip is-plain">
                    按钮历史：{{ historyText(activeResult?.attempt_log?.button_history ?? []) }}
                  </span>
                  <span class="mb-chip is-mastery">
                    已落档做题次数：{{ activeResult?.attempt_count ?? question.attempt_count }}
                  </span>
                  <span v-if="activeResult?.mastery_score !== null && activeResult?.mastery_score !== undefined" class="mb-chip is-mastery">
                    当前掌握度：{{ formatMastery(activeResult.mastery_score) }}
                  </span>
                </div>

                <div class="mastery-edit-row">
                  <span class="mb-field-label" style="margin: 0">
                    <i class="fa-solid fa-chart-line"></i> 手动调整掌握度
                  </span>
                  <input
                    class="mb-input"
                    type="number"
                    step="0.5"
                    style="width: 96px"
                    :value="masteryInput"
                    aria-label="手动调整掌握度"
                    @input="onMasteryInput"
                  />
                  <rizui_button
                    text="更新掌握度"
                    l-icon="fa-solid fa-check"
                    :disabled="masterySaving"
                    @click="applyMastery"
                  />
                  <span class="mb-field-hint">可在批改确认卡 / 题目详情页手动微调掌握度。</span>
                </div>

                <div class="help-result-actions">
                  <rizui_button text="继续修改作答" l-icon="fa-solid fa-pen" @click="continueEditing" />
                  <rizui_button
                    text="完成本轮并清空画布"
                    l-icon="fa-solid fa-broom"
                    primary
                    @click="finishRound"
                  />
                </div>
              </div>
            </template>
          </div>
        </div>
      </div>

      <div v-if="draftOpen" class="draft-panel">
        <div class="draft-panel-head">
          <strong><i class="fa-solid fa-pen-ruler"></i> 草稿纸</strong>
          <rizui_button text="收起" l-icon="fa-solid fa-xmark" @click="toggleDraftOpen" />
        </div>

        <div class="draft-page-tabs">
          <button
            v-for="page in draftPages"
            :key="page.pageIndex"
            type="button"
            class="subject-tab"
            :class="{ 'is-active': page.pageIndex === activeDraftPageIndex }"
            @click="switchDraftPage(page.pageIndex)"
          >
            第 {{ page.pageIndex + 1 }} 页
          </button>
          <button type="button" class="subject-tab" title="新增空白草稿纸页" @click="addDraftPage">
            <i class="fa-solid fa-plus"></i>新增页
          </button>
        </div>

        <PracticeToolbar
          compact
          :tool="draftTool"
          :color="draftColor"
          :size="draftSize"
          :stylus-only="draftStylusOnly"
          :can-undo="(activeDraftPage?.strokes.length ?? 0) > 0"
          :can-redo="(activeDraftPage?.redo.length ?? 0) > 0"
          :has-strokes="(activeDraftPage?.strokes.length ?? 0) > 0"
          @update:tool="setDraftTool"
          @update:color="draftColor = $event"
          @update:size="draftSize = $event"
          @update:stylusOnly="draftStylusOnly = $event"
          @undo="undoDraft"
          @redo="redoDraft"
          @clear="clearDraftPage"
        />

        <div ref="draftSurfaceRef" class="draft-surface">
          <DrawingCanvas
            v-if="activeDraftPage"
            :key="activeDraftPage.pageIndex"
            :strokes="activeDraftPage.strokes"
            :tool="draftTool"
            :color="draftColor"
            :size="draftSize"
            :stylus-only="draftStylusOnly"
            paper
            @stroke="addDraftStroke"
          />
        </div>
        <div class="mb-field-hint" style="margin-top: 8px">
          <i class="fa-solid fa-circle-info"></i>
          可新增多页空白草稿纸；每页独立保存矢量 JSON 与 PNG 快照，打包求助 / 提交时仅上传非空页面。
        </div>
      </div>
    </div>
  </div>
</template>
