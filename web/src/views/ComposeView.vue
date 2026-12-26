<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { rizui_button, rizui_card, rizui_checkbox, rizui_infobox, rizui_text } from 'riz-ui';
import { api } from '@/api/client';
import type { QuestionDetail } from '@/api/types';
import ComposePrintDocument from '@/components/ComposePrintDocument.vue';
import { liveState } from '@/stores/events';
import { toast } from '@/stores/toasts';
import { uiStore } from '@/stores/ui';
import { buildMarkdownExport, downloadBlob } from '@/utils/export-markdown';
import {
  errorMessage,
  formatDateTime,
  formatMastery,
  previewText,
} from '@/utils/format';

interface ComposeEntry {
  id: string;
  question: QuestionDetail | null;
  error: string;
}

type BooleanOptionKey =
  | 'includeKeyIdea'
  | 'includeStandardAnswer'
  | 'includeErrorInfo'
  | 'includeTags';

const router = useRouter();

const entries = ref<ComposeEntry[]>([]);
const loading = ref(false);
const loadError = ref('');
let loadSeq = 0;

const options = reactive({
  title: '错题组卷',
  includeKeyIdea: false,
  includeStandardAnswer: false,
  includeErrorInfo: true,
  includeTags: true,
  answerSpaceHeight: 0,
});

const generatedAt = ref(formatDateTime(new Date().toISOString()));
const exportingZip = ref(false);
const exportingMd = ref(false);
const dragIndex = ref<number | null>(null);

const questions = computed<QuestionDetail[]>(() =>
  entries.value.flatMap((entry) => (entry.question ? [entry.question] : [])),
);
const hasErrors = computed(() => entries.value.some((entry) => entry.error !== ''));

async function refreshEntries(force = false): Promise<void> {
  const ids = [...uiStore.composeIds];
  const sameOrder =
    entries.value.length === ids.length &&
    entries.value.every((entry, index) => entry.id === ids[index]);
  if (!force && sameOrder) return;

  if (ids.length === 0) {
    entries.value = [];
    loading.value = false;
    return;
  }

  loading.value = true;
  const current = ++loadSeq;
  const results = await Promise.all(
    ids.map(async (id): Promise<ComposeEntry> => {
      try {
        const question = await api.getQuestion(id);
        return { id, question, error: '' };
      } catch (error) {
        return { id, question: null, error: errorMessage(error) };
      }
    }),
  );
  if (current === loadSeq) {
    entries.value = results;
    loading.value = false;
    loadError.value = '';
    generatedAt.value = formatDateTime(new Date().toISOString());
  }
}

watch(
  () => uiStore.composeIds.join('|'),
  () => {
    void refreshEntries(false);
  },
  { immediate: true },
);

watch(
  () => liveState.dataRevision,
  () => {
    if (uiStore.composeIds.length > 0) void refreshEntries(true);
  },
);

function applyOrder(next: ComposeEntry[]): void {
  entries.value = next;
  uiStore.composeIds = next.map((entry) => entry.id);
  generatedAt.value = formatDateTime(new Date().toISOString());
}

function moveEntry(from: number, to: number): void {
  if (to < 0 || to >= entries.value.length || from === to) return;
  const next = [...entries.value];
  const [item] = next.splice(from, 1);
  if (!item) return;
  next.splice(to, 0, item);
  applyOrder(next);
}

function moveUp(index: number): void {
  moveEntry(index, index - 1);
}

function moveDown(index: number): void {
  moveEntry(index, index + 1);
}

function onDragStart(index: number, event: DragEvent): void {
  dragIndex.value = index;
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', String(index));
  }
}

function onDragOver(event: DragEvent): void {
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
}

function onDrop(targetIndex: number): void {
  const from = dragIndex.value;
  dragIndex.value = null;
  if (from === null) return;
  moveEntry(from, targetIndex);
}

function removeEntry(id: string): void {
  const next = entries.value.filter((entry) => entry.id !== id);
  applyOrder(next);
  toast.info('已从组卷篮移除');
}

function clearBasket(): void {
  entries.value = [];
  uiStore.composeIds = [];
  generatedAt.value = formatDateTime(new Date().toISOString());
  toast.info('已清空组卷篮');
}

function goBack(): void {
  void router.push('/');
}

function goBrowse(id: string): void {
  void router.push(`/questions/${encodeURIComponent(id)}`);
}

function setOption(key: BooleanOptionKey, value: boolean): void {
  options[key] = Boolean(value);
}

function onAnswerSpaceInput(event: Event): void {
  const numeric = Number((event.target as HTMLInputElement).value);
  options.answerSpaceHeight = Number.isFinite(numeric)
    ? Math.min(120, Math.max(0, Math.round(numeric)))
    : 0;
}

function printPdf(): void {
  if (questions.value.length === 0) {
    toast.warn('组卷篮为空', '请先勾选错题加入组卷篮');
    return;
  }
  window.print();
}

async function exportMarkdown(mode: 'zip' | 'single'): Promise<void> {
  if (questions.value.length === 0) {
    toast.warn('组卷篮为空', '请先勾选错题加入组卷篮');
    return;
  }
  if (exportingZip.value || exportingMd.value) return;
  if (mode === 'zip') exportingZip.value = true;
  else exportingMd.value = true;

  try {
    const result = await buildMarkdownExport(
      questions.value,
      {
        title: options.title,
        includeKeyIdea: options.includeKeyIdea,
        includeStandardAnswer: options.includeStandardAnswer,
        includeErrorInfo: options.includeErrorInfo,
        includeTags: options.includeTags,
      },
      mode,
    );
    downloadBlob(result.blob, result.filename);
    toast.success(
      mode === 'zip' ? 'Markdown ZIP 打包导出完成' : '单文件 Markdown 导出完成',
      result.filename,
    );
  } catch (error) {
    toast.error('Markdown 导出失败', errorMessage(error));
  } finally {
    if (mode === 'zip') exportingZip.value = false;
    else exportingMd.value = false;
  }
}
</script>

<template>
  <div>
    <div class="page-head no-print">
      <div>
        <h1><i class="fa-solid fa-file-export"></i> 组卷与导出</h1>
        <p>
          勾选多题加入组卷篮（搜索页卡片 / 浏览页按钮），拖拽或上下按钮调整题序；支持 A4 PDF
          打印与 Markdown（ZIP / 单文件 Base64）导出。
        </p>
      </div>
      <div class="page-head-actions">
        <rizui_button text="返回搜索与管理" l-icon="fa-solid fa-magnifying-glass" @click="goBack" />
        <rizui_button
          text="打印 / 导出 PDF"
          l-icon="fa-solid fa-print"
          primary
          :disabled="questions.length === 0"
          @click="printPdf"
        />
        <rizui_button
          text="清空组卷篮"
          l-icon="fa-solid fa-eraser"
          danger
          :disabled="entries.length === 0"
          @click="clearBasket"
        />
      </div>
    </div>

    <div class="no-print">
      <rizui_infobox
        type="info"
        text="A4 PDF：点击「打印 / 导出 PDF」后在浏览器打印对话框选择目标「另存为 PDF」、纸张 A4、边距默认、关闭页眉页脚。Markdown 导出支持 ZIP（卷名.md + assets/ 位图与 SVG，零断链）与单文件 .md（SVG 内联 + 图片 Base64 Data URI）。"
      />
      <rizui_infobox v-if="loadError" type="error" :text="`加载组卷篮失败：${loadError}`" />
      <rizui_infobox
        v-if="hasErrors"
        type="warn"
        text="部分题目加载失败（可能已被彻底删除），已从卷面预览中忽略；请在左侧组卷篮中将其移除。"
      />

      <div class="compose-workspace">
        <rizui_card
          :title="`组卷篮（${entries.length} 题）`"
          icon="fa-solid fa-basket-shopping"
          desc="在「搜索与管理」卡片勾选「加入组卷篮」，或在「浏览错题」点击「加入组卷篮」；支持拖拽 / 上下按钮调整题序。"
        >
          <div v-if="loading" class="mb-muted">
            <i class="fa-solid fa-spinner fa-spin"></i> 正在载入题目…
          </div>
          <div v-else-if="entries.length === 0" class="mb-empty">
            <i class="fa-solid fa-file-export"></i>
            <strong>组卷篮为空</strong>
            <span>在搜索与管理页勾选错题卡片上的「加入组卷篮」，或等待 AI 通过 MCP ui_trigger_export_view 送达题组。</span>
            <div style="margin-top: 12px">
              <rizui_button
                text="去搜索与管理选错题"
                l-icon="fa-solid fa-magnifying-glass"
                primary
                @click="goBack"
              />
            </div>
          </div>
          <div v-else class="compose-list">
            <div
              v-for="(entry, index) in entries"
              :key="entry.id"
              class="compose-item"
              :class="{ 'is-dragging': dragIndex === index }"
              draggable="true"
              @dragstart="onDragStart(index, $event)"
              @dragover="onDragOver"
              @drop="onDrop(index)"
              @dragend="dragIndex = null"
            >
              <span class="compose-handle" title="拖拽调整题序">
                <i class="fa-solid fa-grip-vertical"></i>
              </span>
              <span class="stack-index">{{ index + 1 }}</span>
              <div class="mb-grow">
                <div v-if="entry.question" class="mb-row" style="margin-bottom: 4px">
                  <span class="mb-chip is-subject">{{ entry.question.subject }}</span>
                  <span class="mb-chip is-type">{{ entry.question.question_type }}</span>
                  <span class="mb-chip is-mastery">掌握度 {{ formatMastery(entry.question.mastery_score) }}</span>
                </div>
                <div v-if="entry.question" class="compose-item-title">
                  {{ previewText(entry.question.content_md, 90) || `${entry.question.subject} · ${entry.question.question_type}` }}
                </div>
                <div v-else class="mb-muted">题目加载失败：{{ entry.error }}</div>
              </div>
              <div class="mb-row">
                <button
                  type="button"
                  class="mb-icon-btn"
                  title="上移"
                  :disabled="index === 0"
                  @click="moveUp(index)"
                >
                  <i class="fa-solid fa-arrow-up"></i>
                </button>
                <button
                  type="button"
                  class="mb-icon-btn"
                  title="下移"
                  :disabled="index === entries.length - 1"
                  @click="moveDown(index)"
                >
                  <i class="fa-solid fa-arrow-down"></i>
                </button>
                <button
                  type="button"
                  class="mb-icon-btn"
                  title="浏览题目"
                  :disabled="!entry.question"
                  @click="goBrowse(entry.id)"
                >
                  <i class="fa-solid fa-eye"></i>
                </button>
                <button
                  type="button"
                  class="mb-icon-btn is-danger"
                  title="移出组卷篮"
                  @click="removeEntry(entry.id)"
                >
                  <i class="fa-solid fa-xmark"></i>
                </button>
              </div>
            </div>
          </div>
        </rizui_card>

        <rizui_card title="卷面设置与导出" icon="fa-solid fa-sliders">
          <div class="form-stack">
            <div class="mb-field">
              <label class="mb-field-label"><i class="fa-solid fa-heading"></i> 卷头标题</label>
              <rizui_text v-model="options.title" placeholder="错题组卷" />
            </div>
            <div class="mb-field">
              <label class="mb-field-label">
                <i class="fa-solid fa-ruler-vertical"></i> 每题预留空白作答区高度（mm）
              </label>
              <input
                class="mb-input"
                type="number"
                min="0"
                max="120"
                step="5"
                :value="options.answerSpaceHeight"
                aria-label="每题预留空白作答区高度（mm）"
                @input="onAnswerSpaceInput"
              />
              <span class="mb-field-hint">0 表示不预留；A4 打印时按毫米高度在题目下方留白供作答。</span>
            </div>
            <div class="mb-field">
              <label class="mb-field-label"><i class="fa-solid fa-list-check"></i> 导出包含内容（可独立勾选）</label>
              <div class="compose-checks">
                <rizui_checkbox
                  :model-value="options.includeKeyIdea"
                  r-label="关键思路"
                  @update:model-value="setOption('includeKeyIdea', $event)"
                />
                <rizui_checkbox
                  :model-value="options.includeStandardAnswer"
                  r-label="标准答案"
                  @update:model-value="setOption('includeStandardAnswer', $event)"
                />
                <rizui_checkbox
                  :model-value="options.includeErrorInfo"
                  r-label="错因与来源"
                  @update:model-value="setOption('includeErrorInfo', $event)"
                />
                <rizui_checkbox
                  :model-value="options.includeTags"
                  r-label="知识点标签"
                  @update:model-value="setOption('includeTags', $event)"
                />
              </div>
            </div>

            <div class="mb-divider"></div>

            <div class="mb-row">
              <rizui_button
                text="打印 / 导出 PDF"
                l-icon="fa-solid fa-print"
                primary
                :disabled="questions.length === 0"
                @click="printPdf"
              />
              <rizui_button
                text="导出 Markdown（ZIP 打包）"
                l-icon="fa-solid fa-box-archive"
                :disabled="questions.length === 0 || exportingZip"
                @click="exportMarkdown('zip')"
              />
              <rizui_button
                text="导出单文件 .md"
                l-icon="fa-solid fa-file-lines"
                :disabled="questions.length === 0 || exportingMd"
                @click="exportMarkdown('single')"
              />
            </div>
            <span class="mb-field-hint">
              ZIP：输出「卷名.md + assets/」子目录（数据库内位图 + SVG 文件，适配 Obsidian / Typora
              零断链）；单文件：`&lt;svg&gt;` 直接内联，位图转 Base64 Data URI 嵌入。
            </span>
          </div>
        </rizui_card>
      </div>

      <div class="compose-preview-head">
        <h2 class="mb-section-title" style="margin: 0">
          <i class="fa-solid fa-file-pdf"></i> A4 打印预览（WYSIWYG）
        </h2>
        <span class="mb-muted">打印时只输出下方卷面；已启用 break-inside: avoid 防止题目 / 公式 / SVG 跨页截断</span>
      </div>
    </div>

    <div class="compose-paper-wrap">
      <ComposePrintDocument
        :questions="questions"
        :title="options.title"
        :include-key-idea="options.includeKeyIdea"
        :include-standard-answer="options.includeStandardAnswer"
        :include-error-info="options.includeErrorInfo"
        :include-tags="options.includeTags"
        :answer-space-height="options.answerSpaceHeight"
        :generated-at="generatedAt"
      />
    </div>
  </div>
</template>
