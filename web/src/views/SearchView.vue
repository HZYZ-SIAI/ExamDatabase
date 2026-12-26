<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { rizui_button, rizui_card, rizui_dialog, rizui_dropdown, rizui_infobox, rizui_text } from 'riz-ui';
import { ERROR_TYPES, QUESTION_TYPES, SUBJECTS } from '@shared/constants';
import { api } from '@/api/client';
import type { MasteryOp, QuestionSummary } from '@/api/types';
import KnowledgeFilterPanel from '@/components/KnowledgeFilterPanel.vue';
import QuestionCard from '@/components/QuestionCard.vue';
import { liveState } from '@/stores/events';
import { loadKnowledge } from '@/stores/knowledge';
import { buildFilterParams, resetSearchFilters, searchStore } from '@/stores/search';
import { toast } from '@/stores/toasts';
import { uiStore } from '@/stores/ui';
import { errorMessage, formatDateTime, previewText } from '@/utils/format';

const router = useRouter();

const subjectOptions = computed(() => [
  { value: '', label: '全部科目' },
  ...SUBJECTS.map((subject) => ({ value: subject, label: subject })),
]);

const allQuestionTypes = [...new Set(SUBJECTS.flatMap((subject) => [...QUESTION_TYPES[subject]]))];

const questionTypeOptions = computed(() => {
  const subject = searchStore.filters.subject;
  const types: readonly string[] = subject ? QUESTION_TYPES[subject] : allQuestionTypes;
  return [{ value: '', label: '全部题型' }, ...types.map((type) => ({ value: type, label: type }))];
});

const errorTypeOptions = computed(() => [
  { value: '', label: '全部错因' },
  ...ERROR_TYPES.map((errorType) => ({ value: errorType, label: errorType })),
]);

const orderByOptions = [
  { value: '', label: '默认排序（关键词按相关度）' },
  { value: 'created_at', label: '创建时间' },
  { value: 'updated_at', label: '更新时间' },
  { value: 'mastery_score', label: '掌握度' },
  { value: 'last_practiced_at', label: '最近练习时间' },
];

const orderOptions = [
  { value: 'desc', label: '降序' },
  { value: 'asc', label: '升序' },
];

const pageSizeOptions = [10, 20, 50, 100];

const items = ref<QuestionSummary[]>([]);
const total = ref(0);
const loading = ref(false);
const loadError = ref('');
let fetchTimer: number | null = null;
let requestSeq = 0;

const totalPages = computed(() => Math.max(1, Math.ceil(total.value / searchStore.pageSize)));

watch(
  () => searchStore.filters.subject,
  (subject) => {
    if (!subject) return;
    const currentType = searchStore.filters.question_type;
    if (currentType && !(QUESTION_TYPES[subject] as readonly string[]).includes(currentType)) {
      searchStore.filters.question_type = '';
    }
  },
);

async function load(): Promise<void> {
  const seq = ++requestSeq;
  loading.value = true;
  loadError.value = '';
  try {
    const result = await api.searchQuestions(buildFilterParams());
    if (seq !== requestSeq) return;
    items.value = result.items;
    total.value = result.total;
    const maxPage = Math.max(1, Math.ceil(result.total / searchStore.pageSize));
    if (searchStore.page > maxPage) {
      searchStore.page = maxPage;
    }
  } catch (error) {
    if (seq !== requestSeq) return;
    loadError.value = errorMessage(error);
    items.value = [];
    total.value = 0;
  } finally {
    if (seq === requestSeq) loading.value = false;
  }
}

function scheduleLoad(delay = 280): void {
  if (fetchTimer !== null) window.clearTimeout(fetchTimer);
  fetchTimer = window.setTimeout(() => {
    fetchTimer = null;
    void load();
  }, delay);
}

function loadNow(): void {
  if (fetchTimer !== null) {
    window.clearTimeout(fetchTimer);
    fetchTimer = null;
  }
  void load();
}

watch(
  () => searchStore.filters,
  () => {
    searchStore.page = 1;
    scheduleLoad();
  },
  { deep: true },
);

watch(
  () => [searchStore.page, searchStore.pageSize, searchStore.revision, liveState.dataRevision],
  () => {
    scheduleLoad(140);
  },
);

onMounted(() => {
  void loadKnowledge();
  void load();
});

onBeforeUnmount(() => {
  if (fetchTimer !== null) window.clearTimeout(fetchTimer);
});

function clearFilters(): void {
  resetSearchFilters();
  loadNow();
}

function toggleBetterSolution(): void {
  searchStore.filters.error_type =
    searchStore.filters.error_type === '没错但是有更好的解法' ? '' : '没错但是有更好的解法';
}

function onMasteryOpChange(event: Event): void {
  const value = (event.target as HTMLSelectElement).value as MasteryOp;
  searchStore.filters.masteryOp = value;
  if (value === 'any') {
    searchStore.filters.masteryValue = null;
    searchStore.filters.masteryValue2 = null;
  }
}

function toNumberOrNull(raw: string): number | null {
  if (raw.trim() === '') return null;
  const numeric = Number(raw);
  return Number.isFinite(numeric) ? numeric : null;
}

function onMasteryValueInput(event: Event): void {
  searchStore.filters.masteryValue = toNumberOrNull((event.target as HTMLInputElement).value);
}

function onMasteryValue2Input(event: Event): void {
  searchStore.filters.masteryValue2 = toNumberOrNull((event.target as HTMLInputElement).value);
}

function onTriStateChange(field: 'has_image' | 'has_svg', event: Event): void {
  const value = (event.target as HTMLSelectElement).value;
  searchStore.filters[field] = value === 'yes' ? 'yes' : value === 'no' ? 'no' : '';
}

function onCreatedFromInput(event: Event): void {
  searchStore.filters.created_from = (event.target as HTMLInputElement).value;
}

function onCreatedToInput(event: Event): void {
  searchStore.filters.created_to = (event.target as HTMLInputElement).value;
}

function onPageSizeChange(event: Event): void {
  const value = Number((event.target as HTMLSelectElement).value);
  if (Number.isFinite(value) && value >= 1) {
    searchStore.pageSize = value;
    searchStore.page = 1;
  }
}

function goPage(page: number): void {
  const target = Math.min(Math.max(1, page), totalPages.value);
  if (target !== searchStore.page) searchStore.page = target;
}

function viewQuestion(id: string): void {
  void router.push(`/questions/${encodeURIComponent(id)}`);
}

function editQuestion(id: string): void {
  void router.push(`/questions/${encodeURIComponent(id)}/edit`);
}

function isInCompose(id: string): boolean {
  return uiStore.composeIds.includes(id);
}

function toggleCompose(id: string, selected: boolean): void {
  if (selected) {
    if (!uiStore.composeIds.includes(id)) {
      uiStore.composeIds = [...uiStore.composeIds, id];
    }
  } else {
    uiStore.composeIds = uiStore.composeIds.filter((item) => item !== id);
  }
}

const deleteTarget = ref<QuestionSummary | null>(null);
const deleting = ref(false);

function askDelete(question: QuestionSummary): void {
  deleteTarget.value = question;
}

function closeDeleteDialog(): void {
  if (deleting.value) return;
  deleteTarget.value = null;
}

function onDeleteDialogShow(value: boolean): void {
  if (!value) closeDeleteDialog();
}

async function confirmDelete(): Promise<void> {
  const target = deleteTarget.value;
  if (!target) return;
  deleting.value = true;
  try {
    await api.softDeleteQuestion(target.id);
    toast.success('已移入回收站', `${target.subject} · ${target.question_type} · 可在回收站恢复或彻底删除`);
    deleteTarget.value = null;
    if (items.value.length === 1 && searchStore.page > 1) {
      searchStore.page -= 1;
    } else {
      loadNow();
    }
  } catch (error) {
    toast.error('删除失败', errorMessage(error));
  } finally {
    deleting.value = false;
  }
}
</script>

<template>
  <div>
    <div class="page-head">
      <div>
        <h1><i class="fa-solid fa-magnifying-glass"></i> 搜索与管理</h1>
        <p>FTS5 全文搜索 + 组合筛选错题；点击「浏览」进入清爽阅读视图，或「编辑」修改题目。</p>
      </div>
      <div class="page-head-actions">
        <rizui_button
          text="从 MD 导入错题"
          l-icon="fa-solid fa-file-import"
          @click="router.push({ path: '/questions/new', query: { mdImport: '1' } })"
        />
        <rizui_button
          :text="`组卷篮（${uiStore.composeIds.length}）`"
          l-icon="fa-solid fa-basket-shopping"
          :primary="uiStore.composeIds.length > 0"
          @click="router.push('/compose')"
        />
        <rizui_button
          text="新建错题"
          l-icon="fa-solid fa-plus"
          primary
          @click="router.push('/questions/new')"
        />
      </div>
    </div>

    <rizui_card
      title="筛选与全文检索"
      desc="关键词 ≥3 字走 FTS5 trigram 分词；1–2 字自动回退 LIKE 子串匹配；所有筛选条件可组合。"
      icon="fa-solid fa-filter"
    >
      <div class="search-bar">
        <div class="mb-grow">
          <rizui_text
            v-model="searchStore.filters.q"
            placeholder="全文搜索：题干 / 关键思路 / 标准答案 / 错因备注 / 来源（如：单调性、导数）"
            @enter="loadNow"
          />
        </div>
        <rizui_button text="搜索" l-icon="fa-solid fa-magnifying-glass" primary @click="loadNow" />
        <button
          type="button"
          class="quick-chip"
          :class="{ 'is-active': searchStore.filters.error_type === '没错但是有更好的解法' }"
          title="一键筛出「没错但是有更好的解法」错题"
          @click="toggleBetterSolution"
        >
          <i class="fa-solid fa-lightbulb"></i> 更好解法
        </button>
      </div>

      <div class="filter-grid">
        <div class="mb-field">
          <label class="mb-field-label"><i class="fa-solid fa-book"></i> 科目</label>
          <rizui_dropdown v-model="searchStore.filters.subject" :options="subjectOptions" />
        </div>
        <div class="mb-field">
          <label class="mb-field-label"><i class="fa-solid fa-list-check"></i> 题型</label>
          <rizui_dropdown v-model="searchStore.filters.question_type" :options="questionTypeOptions" />
        </div>
        <div class="mb-field">
          <label class="mb-field-label"><i class="fa-solid fa-circle-exclamation"></i> 错因</label>
          <rizui_dropdown v-model="searchStore.filters.error_type" :options="errorTypeOptions" />
        </div>
        <div class="mb-field">
          <label class="mb-field-label"><i class="fa-solid fa-chart-line"></i> 掌握度</label>
          <div class="mastery-controls">
            <select
              class="mb-select"
              :value="searchStore.filters.masteryOp"
              aria-label="掌握度比较方式"
              @change="onMasteryOpChange"
            >
              <option value="any">不限</option>
              <option value="eq">=</option>
              <option value="lt">&lt;</option>
              <option value="lte">≤</option>
              <option value="gt">&gt;</option>
              <option value="gte">≥</option>
              <option value="range">区间</option>
            </select>
            <template v-if="searchStore.filters.masteryOp !== 'any'">
              <input
                class="mb-input"
                type="number"
                step="0.5"
                placeholder="数值"
                :value="searchStore.filters.masteryValue ?? ''"
                @input="onMasteryValueInput"
              />
              <template v-if="searchStore.filters.masteryOp === 'range'">
                <span class="mb-muted">~</span>
                <input
                  class="mb-input"
                  type="number"
                  step="0.5"
                  placeholder="上限"
                  :value="searchStore.filters.masteryValue2 ?? ''"
                  @input="onMasteryValue2Input"
                />
              </template>
            </template>
          </div>
        </div>
        <div class="mb-field">
          <label class="mb-field-label"><i class="fa-solid fa-image"></i> 是否含位图</label>
          <select
            class="mb-select"
            :value="searchStore.filters.has_image"
            aria-label="是否含位图"
            @change="onTriStateChange('has_image', $event)"
          >
            <option value="">不限</option>
            <option value="yes">含位图</option>
            <option value="no">不含位图</option>
          </select>
        </div>
        <div class="mb-field">
          <label class="mb-field-label"><i class="fa-solid fa-draw-polygon"></i> 是否含 SVG</label>
          <select
            class="mb-select"
            :value="searchStore.filters.has_svg"
            aria-label="是否含 SVG"
            @change="onTriStateChange('has_svg', $event)"
          >
            <option value="">不限</option>
            <option value="yes">含 SVG</option>
            <option value="no">不含 SVG</option>
          </select>
        </div>
        <div class="mb-field" style="grid-column: span 2; position: relative">
          <KnowledgeFilterPanel
            :major-ids="searchStore.filters.major_ids"
            :minor-ids="searchStore.filters.minor_ids"
            :subject="searchStore.filters.subject"
            @update:major-ids="searchStore.filters.major_ids = $event"
            @update:minor-ids="searchStore.filters.minor_ids = $event"
          />
        </div>
        <div class="mb-field">
          <label class="mb-field-label"><i class="fa-solid fa-calendar-days"></i> 创建日期从</label>
          <input
            class="mb-input"
            type="date"
            :value="searchStore.filters.created_from"
            aria-label="创建日期从"
            @input="onCreatedFromInput"
          />
        </div>
        <div class="mb-field">
          <label class="mb-field-label"><i class="fa-solid fa-calendar-check"></i> 创建日期到</label>
          <input
            class="mb-input"
            type="date"
            :value="searchStore.filters.created_to"
            aria-label="创建日期到"
            @input="onCreatedToInput"
          />
        </div>
        <div class="mb-field">
          <label class="mb-field-label"><i class="fa-solid fa-sort"></i> 排序字段</label>
          <rizui_dropdown v-model="searchStore.filters.order_by" :options="orderByOptions" />
        </div>
        <div class="mb-field">
          <label class="mb-field-label"><i class="fa-solid fa-arrow-up-wide-short"></i> 排序方向</label>
          <rizui_dropdown v-model="searchStore.filters.order" :options="orderOptions" />
        </div>
      </div>

      <div class="filter-actions">
        <span class="mb-muted">
          <i class="fa-solid fa-circle-info"></i>
          掌握度示例：`= 0` 选 `=` 并填 0；`&lt; 1.5` 选 `&lt;` 并填 1.5；区间需满足 min ≤ 掌握度 ≤ max。
        </span>
        <rizui_button text="清空全部筛选" l-icon="fa-solid fa-eraser" @click="clearFilters" />
      </div>
    </rizui_card>

    <div class="results-meta">
      <div>
        <template v-if="loading">
          <i class="fa-solid fa-spinner fa-spin"></i> 正在检索…
        </template>
        <template v-else>
          共找到 <strong style="color: var(--rz-text)">{{ total }}</strong> 道错题
          <span v-if="total > 0"> · 第 {{ searchStore.page }} / {{ totalPages }} 页</span>
        </template>
      </div>
      <div class="mb-row">
        <label class="mb-muted" for="page-size-select">每页</label>
        <select
          id="page-size-select"
          class="mb-select"
          :value="String(searchStore.pageSize)"
          @change="onPageSizeChange"
        >
          <option v-for="size in pageSizeOptions" :key="size" :value="String(size)">{{ size }} 题</option>
        </select>
      </div>
    </div>

    <rizui_infobox v-if="loadError" type="error" :text="`加载失败：${loadError}`" />

    <div v-if="!loading && !loadError && items.length === 0" class="mb-panel mb-empty">
      <i class="fa-solid fa-inbox"></i>
      <strong>没有找到符合条件的错题</strong>
      <span>可以调整筛选条件，或直接录入一道新错题。</span>
      <div style="margin-top: 12px">
        <rizui_button
          text="新建错题"
          l-icon="fa-solid fa-plus"
          primary
          @click="router.push('/questions/new')"
        />
      </div>
    </div>

    <QuestionCard
      v-for="question in items"
      :key="question.id"
      :question="question"
      mode="active"
      selectable
      :selected="isInCompose(question.id)"
      @view="viewQuestion"
      @edit="editQuestion"
      @delete="askDelete(question)"
      @toggle-select="toggleCompose"
    />

    <div v-if="total > searchStore.pageSize" class="pagination">
      <rizui_button
        text="上一页"
        l-icon="fa-solid fa-chevron-left"
        :disabled="searchStore.page <= 1"
        @click="goPage(searchStore.page - 1)"
      />
      <span class="pagination-info">第 {{ searchStore.page }} / {{ totalPages }} 页 · 共 {{ total }} 题</span>
      <rizui_button
        text="下一页"
        r-icon="fa-solid fa-chevron-right"
        :disabled="searchStore.page >= totalPages"
        @click="goPage(searchStore.page + 1)"
      />
    </div>

    <rizui_dialog
      :show="deleteTarget !== null"
      title="移入回收站"
      icon="fa-solid fa-trash-can"
      width="520px"
      @update:show="onDeleteDialogShow"
    >
      <div v-if="deleteTarget" class="dialog-message">
        确定将下面这道错题移入回收站吗？
        <div style="margin-top: 8px" class="mb-row">
          <span class="mb-chip is-subject">{{ deleteTarget.subject }}</span>
          <span class="mb-chip is-type">{{ deleteTarget.question_type }}</span>
          <span class="mb-chip is-plain">创建于 {{ formatDateTime(deleteTarget.created_at) }}</span>
        </div>
        <p style="margin: 8px 0 0">{{ previewText(deleteTarget.content_md || '（无文字题干）', 120) }}</p>
        <p class="mb-muted" style="margin: 8px 0 0">
          这是软删除：题目进入回收站，可随时恢复；清空回收站时才会永久删除并触发孤立资源清理。
        </p>
      </div>
      <template #footer>
        <rizui_button text="取消" :disabled="deleting" @click="closeDeleteDialog" />
        <rizui_button
          text="移入回收站"
          l-icon="fa-solid fa-trash-can"
          danger
          :disabled="deleting"
          @click="confirmDelete"
        />
      </template>
    </rizui_dialog>
  </div>
</template>
