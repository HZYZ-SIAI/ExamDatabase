<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { rizui_button, rizui_dialog, rizui_infobox } from 'riz-ui';
import { api, assetUrl } from '@/api/client';
import type { AttemptLog, QuestionDetail } from '@/api/types';
import MathMarkdown from '@/components/MathMarkdown.vue';
import QuestionContent from '@/components/QuestionContent.vue';
import { liveState } from '@/stores/events';
import { toast } from '@/stores/toasts';
import { setPracticeQueue, uiStore } from '@/stores/ui';
import { errorMessage, formatDateTime, formatMastery, helpActionLabel } from '@/utils/format';

const route = useRoute();
const router = useRouter();

const question = ref<QuestionDetail | null>(null);
const loading = ref(false);
const loadError = ref('');
const keyIdeaOpen = ref(false);
const standardOpen = ref(false);
const logsOpen = ref(false);
const deleteDialogOpen = ref(false);
const deleting = ref(false);

const questionId = computed(() => (typeof route.params.id === 'string' ? route.params.id : ''));

function applyExpandFromQuery(): void {
  keyIdeaOpen.value = route.query.expandKeyIdea === '1';
  standardOpen.value = route.query.expandStandardAnswer === '1';
}

async function loadQuestion(): Promise<void> {
  const id = questionId.value;
  if (!id) return;
  loading.value = true;
  loadError.value = '';
  try {
    const data = await api.getQuestion(id);
    question.value = data;
    uiStore.lastQuestionId = id;
  } catch (error) {
    loadError.value = errorMessage(error);
    question.value = null;
  } finally {
    loading.value = false;
  }
}

watch(
  questionId,
  () => {
    logsOpen.value = false;
    applyExpandFromQuery();
    void loadQuestion();
  },
  { immediate: true },
);

watch(
  () => [route.query.expandKeyIdea, route.query.expandStandardAnswer],
  () => {
    applyExpandFromQuery();
  },
);

watch(
  () => liveState.dataRevision,
  () => {
    if (questionId.value) void loadQuestion();
  },
);

const hasKeyIdea = computed(() => {
  const q = question.value;
  if (!q) return false;
  return Boolean((q.key_idea_md ?? '').trim() || (q.key_idea_svg ?? '').trim());
});

const hasStandardAnswer = computed(() => {
  const q = question.value;
  if (!q) return false;
  return Boolean(
    (q.standard_answer_md ?? '').trim() ||
      (q.standard_answer_svg ?? '').trim() ||
      q.answer_images.length > 0,
  );
});

const bothOpen = computed(() => keyIdeaOpen.value && standardOpen.value);

function toggleAll(): void {
  const next = !bothOpen.value;
  keyIdeaOpen.value = next;
  standardOpen.value = next;
}

interface LogImage {
  url: string;
  label: string;
}

function collectLogImages(log: AttemptLog): LogImage[] {
  const images: LogImage[] = [];
  if (log.annotation_png_asset_id) {
    images.push({ url: assetUrl(log.annotation_png_asset_id), label: '题干叠加批注图' });
  }
  const pages = [...log.draft_pages].sort((a, b) => a.page_index - b.page_index);
  for (const page of pages) {
    if (page.png_asset_id) {
      images.push({ url: assetUrl(page.png_asset_id), label: `草稿纸第 ${page.page_index + 1} 页` });
    }
  }
  return images;
}

const orderedLogs = computed(() => {
  const q = question.value;
  if (!q) return [] as Array<{ log: AttemptLog; images: LogImage[] }>;
  return [...q.attempt_logs].reverse().map((log) => ({ log, images: collectLogImages(log) }));
});

function goBack(): void {
  void router.push('/');
}

function goEdit(): void {
  if (!question.value) return;
  void router.push(`/questions/${encodeURIComponent(question.value.id)}/edit`);
}

function startPractice(): void {
  if (!question.value) return;
  setPracticeQueue([question.value.id]);
  toast.info('已载入做题队列', '1 题 · 进入做题模式（批注层 / 草稿纸 / 三按钮求助）');
  void router.push('/practice');
}

const inCompose = computed(() => (question.value ? uiStore.composeIds.includes(question.value.id) : false));

function toggleCompose(): void {
  const current = question.value;
  if (!current) return;
  if (uiStore.composeIds.includes(current.id)) {
    uiStore.composeIds = uiStore.composeIds.filter((id) => id !== current.id);
    toast.info('已移出组卷篮');
  } else {
    uiStore.composeIds = [...uiStore.composeIds, current.id];
    toast.info('已加入组卷篮', '可前往「组卷与导出」页调整题序并打印 / 导出');
  }
}

function askDelete(): void {
  deleteDialogOpen.value = true;
}

function onDeleteDialogShow(value: boolean): void {
  if (!value && !deleting.value) deleteDialogOpen.value = false;
}

async function confirmDelete(): Promise<void> {
  if (!question.value) return;
  deleting.value = true;
  try {
    await api.softDeleteQuestion(question.value.id);
    toast.success('已移入回收站', `${question.value.subject} · ${question.value.question_type}`);
    deleteDialogOpen.value = false;
    void router.push('/');
  } catch (error) {
    toast.error('删除失败', errorMessage(error));
  } finally {
    deleting.value = false;
  }
}
</script>

<template>
  <div class="browse-shell">
    <div class="browse-head">
      <div class="mb-row">
        <rizui_button text="返回" l-icon="fa-solid fa-arrow-left" @click="goBack" />
        <strong style="font-size: 15px">题目浏览</strong>
      </div>
      <div class="mb-row" v-if="question">
        <rizui_button
          :text="bothOpen ? '收起全部' : '展开全部'"
          :l-icon="bothOpen ? 'fa-solid fa-compress' : 'fa-solid fa-expand'"
          @click="toggleAll"
        />
        <rizui_button text="开始做题" l-icon="fa-solid fa-pen-to-square" primary @click="startPractice" />
        <rizui_button
          :text="inCompose ? '移出组卷篮' : '加入组卷篮'"
          l-icon="fa-solid fa-basket-shopping"
          @click="toggleCompose"
        />
        <rizui_button text="编辑" l-icon="fa-solid fa-pen" @click="goEdit" />
        <rizui_button text="移入回收站" l-icon="fa-solid fa-trash-can" danger @click="askDelete" />
      </div>
    </div>

    <rizui_infobox v-if="loadError" type="error" :text="`加载题目失败：${loadError}`" />
    <div v-if="loading" class="mb-panel mb-muted">
      <i class="fa-solid fa-spinner fa-spin"></i> 正在加载题目…
    </div>

    <template v-if="question && !loading">
      <rizui_infobox
        v-if="question.deleted_at"
        type="warn"
        text="该题目目前在回收站中。可以到「回收站」恢复；恢复前不能编辑。"
      />

      <article class="browse-card">
        <div class="browse-meta">
          <span class="mb-chip is-subject">{{ question.subject }}</span>
          <span class="mb-chip is-type">{{ question.question_type }}</span>
          <span
            v-if="question.error_type"
            class="mb-chip is-error"
            :class="{ 'is-better': question.error_type === '没错但是有更好的解法' }"
          >
            <i class="fa-solid fa-circle-exclamation"></i>{{ question.error_type }}
          </span>
          <span class="mb-chip is-mastery">
            <i class="fa-solid fa-chart-line"></i>掌握度 {{ formatMastery(question.mastery_score) }}
          </span>
          <span class="mb-chip is-plain">已练 {{ question.attempt_count }} 次</span>
          <span v-if="question.attempt_logs.length > 0" class="mb-chip is-plain">
            留档 {{ question.attempt_logs.length }} 条
          </span>
          <span v-if="question.has_svg" class="mb-chip is-plain">含 SVG</span>
          <span v-if="question.has_image" class="mb-chip is-plain">含位图</span>
        </div>

        <QuestionContent
          :md="question.content_md"
          :svg="question.content_svg"
          :images="question.content_images"
        />

        <div v-if="question.tags.length > 0" class="q-card-tags">
          <span
            v-for="tag in question.tags"
            :key="`${tag.major_id}-${tag.minor_id}`"
            class="mb-chip is-tag"
            :title="`${tag.subject} · ${tag.book_label || '通用'} · ${tag.major_name}`"
          >
            {{ tag.major_name }} / {{ tag.minor_name }}
          </span>
        </div>

        <div class="browse-info-line">
          <span><strong>来源：</strong>{{ question.source || '未填写' }}</span>
          <span v-if="question.error_note"><strong>错因备注：</strong>{{ question.error_note }}</span>
          <span><strong>创建：</strong>{{ formatDateTime(question.created_at) }}</span>
          <span><strong>更新：</strong>{{ formatDateTime(question.updated_at) }}</span>
          <span v-if="question.last_practiced_at">
            <strong>最近练习：</strong>{{ formatDateTime(question.last_practiced_at) }}
          </span>
        </div>
      </article>

      <section class="collapse-section" :class="{ 'is-open': keyIdeaOpen }">
        <button type="button" class="collapse-head" @click="keyIdeaOpen = !keyIdeaOpen">
          <span class="collapse-head-left">
            <i class="fa-solid fa-lightbulb"></i> 关键思路
            <span class="mb-chip is-plain" v-if="!hasKeyIdea">暂无</span>
          </span>
          <span class="collapse-head-left">
            <span class="mb-muted">{{ keyIdeaOpen ? '收起' : '展开' }}</span>
            <i class="fa-solid fa-chevron-down collapse-chevron"></i>
          </span>
        </button>
        <div v-if="keyIdeaOpen" class="collapse-body">
          <QuestionContent v-if="hasKeyIdea" :md="question.key_idea_md" :svg="question.key_idea_svg" />
          <div v-else class="collapsed-hint">这道题还没有填写关键思路。</div>
        </div>
        <div v-else class="collapsed-hint">默认折叠 · 点击展开查看破题方向与关键步骤</div>
      </section>

      <section class="collapse-section" :class="{ 'is-open': standardOpen }">
        <button type="button" class="collapse-head" @click="standardOpen = !standardOpen">
          <span class="collapse-head-left">
            <i class="fa-solid fa-check-double"></i> 标准答案
            <span class="mb-chip is-plain" v-if="!hasStandardAnswer">暂无</span>
          </span>
          <span class="collapse-head-left">
            <span class="mb-muted">{{ standardOpen ? '收起' : '展开' }}</span>
            <i class="fa-solid fa-chevron-down collapse-chevron"></i>
          </span>
        </button>
        <div v-if="standardOpen" class="collapse-body">
          <QuestionContent
            v-if="hasStandardAnswer"
            :md="question.standard_answer_md"
            :svg="question.standard_answer_svg"
            :images="question.answer_images"
          />
          <div v-else class="collapsed-hint">这道题还没有填写标准答案。</div>
        </div>
        <div v-else class="collapsed-hint">默认折叠 · 点击展开查看完整标准答案与推导</div>
      </section>

      <section class="collapse-section" :class="{ 'is-open': logsOpen }">
        <button type="button" class="collapse-head" @click="logsOpen = !logsOpen">
          <span class="collapse-head-left">
            <i class="fa-solid fa-clock-rotate-left"></i> 历次做题留档
            <span class="mb-chip is-plain">{{ question.attempt_logs.length }}</span>
          </span>
          <span class="collapse-head-left">
            <span class="mb-muted">{{ logsOpen ? '收起' : '展开' }}</span>
            <i class="fa-solid fa-chevron-down collapse-chevron"></i>
          </span>
        </button>
        <div v-if="logsOpen" class="collapse-body">
          <div v-if="orderedLogs.length === 0" class="collapsed-hint">
            暂无做题留档。做题模式提交后，AI 批改结果会以不可覆写的方式存入 attempt_logs。
          </div>
          <div v-for="entry in orderedLogs" :key="entry.log.id" class="attempt-log-item">
            <div class="attempt-log-head">
              <span class="attempt-log-time">{{ formatDateTime(entry.log.created_at) }}</span>
              <span
                v-for="(action, actionIndex) in entry.log.button_history"
                :key="`${entry.log.id}-action-${actionIndex}`"
                class="mb-chip"
                :class="action === 'submit' ? 'is-mastery' : 'is-error'"
              >
                {{ helpActionLabel(action) }}
              </span>
              <span v-if="entry.log.suggested_error_type" class="mb-chip is-error">
                错因：{{ entry.log.suggested_error_type }}
              </span>
              <span class="mb-chip is-mastery">
                建议 +{{ formatMastery(entry.log.score_delta) }} · 生效 +{{ formatMastery(entry.log.applied_score_delta) }}
              </span>
            </div>

            <div v-if="entry.images.length > 0" class="attempt-log-images">
              <figure v-for="(image, imageIndex) in entry.images" :key="`${entry.log.id}-img-${imageIndex}`" class="attempt-figure">
                <a :href="image.url" target="_blank" rel="noopener noreferrer">
                  <img :src="image.url" :alt="image.label" loading="lazy" />
                </a>
                <figcaption>{{ image.label }}</figcaption>
              </figure>
            </div>

            <div v-if="entry.log.ai_reply_md" class="attempt-log-reply">
              <MathMarkdown :source="entry.log.ai_reply_md" />
            </div>
            <div v-else class="mb-muted" style="margin-top: 6px">（该次留档没有 AI 点评文本）</div>
          </div>
        </div>
        <div v-else class="collapsed-hint">
          底部可折叠 · 查看历史批注合成图、各页草稿纸图与 AI 点评全文
        </div>
      </section>
    </template>

    <rizui_dialog
      :show="deleteDialogOpen"
      title="移入回收站"
      icon="fa-solid fa-trash-can"
      width="500px"
      @update:show="onDeleteDialogShow"
    >
      <div class="dialog-message">
        确定将这道错题移入回收站吗？题目可随时从回收站恢复；清空回收站时才会永久删除并触发孤立资源清理。
      </div>
      <template #footer>
        <rizui_button text="取消" :disabled="deleting" @click="deleteDialogOpen = false" />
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
