<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { rizui_button, rizui_card, rizui_dropdown, rizui_infobox, rizui_text } from 'riz-ui';
import {
  ERROR_TYPES,
  QUESTION_TYPES,
  SUBJECTS,
  isValidQuestionType,
  type ErrorType,
  type Subject,
} from '@shared/constants';
import type { MdImportApplyPayload } from '@shared/md-import';
import { api } from '@/api/client';
import type { QuestionDetail, QuestionImageRef, QuestionWritePayload } from '@/api/types';
import ImageUploader from '@/components/ImageUploader.vue';
import KnowledgeSelector from '@/components/KnowledgeSelector.vue';
import MathMarkdown from '@/components/MathMarkdown.vue';
import MdImportDialog from '@/components/MdImportDialog.vue';
import QuestionContent from '@/components/QuestionContent.vue';
import { loadKnowledge } from '@/stores/knowledge';
import { toast } from '@/stores/toasts';
import { errorMessage } from '@/utils/format';

interface EditForm {
  subject: Subject | '';
  question_type: string;
  content_md: string;
  content_svg: string;
  content_images: QuestionImageRef[];
  error_type: ErrorType | '';
  error_note: string;
  key_idea_md: string;
  key_idea_svg: string;
  standard_answer_md: string;
  standard_answer_svg: string;
  answer_images: QuestionImageRef[];
  source: string;
  mastery_score: number;
  minor_ids: number[];
}

function emptyForm(): EditForm {
  return {
    subject: '',
    question_type: '',
    content_md: '',
    content_svg: '',
    content_images: [],
    error_type: '',
    error_note: '',
    key_idea_md: '',
    key_idea_svg: '',
    standard_answer_md: '',
    standard_answer_svg: '',
    answer_images: [],
    source: '',
    mastery_score: 0,
    minor_ids: [],
  };
}

const route = useRoute();
const router = useRouter();

const questionId = computed(() => (typeof route.params.id === 'string' ? route.params.id : ''));
const isEdit = computed(() => questionId.value !== '');

const form = reactive<EditForm>(emptyForm());
const loading = ref(false);
const saving = ref(false);
const loadError = ref('');
const formError = ref('');
const deletedWarning = ref(false);
const mdImportOpen = ref(false);

const subjectOptions = [
  { value: '', label: '请选择科目' },
  ...SUBJECTS.map((subject) => ({ value: subject, label: subject })),
];

const questionTypeOptions = computed(() => {
  const subject = form.subject;
  if (!subject) return [{ value: '', label: '请先选择科目' }];
  const types: readonly string[] = QUESTION_TYPES[subject];
  return [{ value: '', label: '请选择题型' }, ...types.map((type) => ({ value: type, label: type }))];
});

const errorTypeOptions = [
  { value: '', label: '未归类（可稍后补充）' },
  ...ERROR_TYPES.map((errorType) => ({ value: errorType, label: errorType })),
];

watch(
  () => form.subject,
  (subject) => {
    if (subject && form.question_type && !isValidQuestionType(subject, form.question_type)) {
      form.question_type = '';
    }
  },
);

function resetForm(): void {
  Object.assign(form, emptyForm());
  formError.value = '';
  loadError.value = '';
  deletedWarning.value = false;
}

function applyQuestion(question: QuestionDetail): void {
  form.subject = question.subject;
  form.question_type = question.question_type;
  form.content_md = question.content_md ?? '';
  form.content_svg = question.content_svg ?? '';
  form.content_images = question.content_images.map((image) => ({ ...image }));
  form.error_type = question.error_type ?? '';
  form.error_note = question.error_note ?? '';
  form.key_idea_md = question.key_idea_md ?? '';
  form.key_idea_svg = question.key_idea_svg ?? '';
  form.standard_answer_md = question.standard_answer_md ?? '';
  form.standard_answer_svg = question.standard_answer_svg ?? '';
  form.answer_images = question.answer_images.map((image) => ({ ...image }));
  form.source = question.source ?? '';
  form.mastery_score = Number(question.mastery_score);
  form.minor_ids = question.tags.map((tag) => tag.minor_id);
  deletedWarning.value = question.deleted_at !== null;
}

function applyMdImport(payload: MdImportApplyPayload): void {
  form.subject = payload.subject ?? '';
  form.question_type = payload.question_type;
  form.content_md = payload.content_md;
  form.content_svg = payload.content_svg;
  form.key_idea_md = payload.key_idea_md;
  form.key_idea_svg = payload.key_idea_svg;
  form.standard_answer_md = payload.standard_answer_md;
  form.standard_answer_svg = payload.standard_answer_svg;
  form.error_type = payload.error_type;
  form.error_note = payload.error_note;
  form.source = payload.source;
  if (typeof payload.mastery_score === 'number') {
    form.mastery_score = payload.mastery_score;
  }
  form.minor_ids = [...payload.minor_ids];
  formError.value = '';
}

async function loadQuestion(): Promise<void> {
  if (!isEdit.value) {
    resetForm();
    return;
  }
  loading.value = true;
  loadError.value = '';
  formError.value = '';
  try {
    const question = await api.getQuestion(questionId.value);
    applyQuestion(question);
  } catch (error) {
    loadError.value = errorMessage(error);
  } finally {
    loading.value = false;
  }
}

watch(
  questionId,
  () => {
    void loadQuestion();
  },
  { immediate: true },
);

onMounted(() => {
  void loadKnowledge();
  if (route.query.mdImport === '1') {
    mdImportOpen.value = true;
    const nextQuery = { ...route.query };
    delete nextQuery.mdImport;
    void router.replace({ path: route.path, query: nextQuery });
  }
});

function onMasteryInput(event: Event): void {
  const numeric = Number((event.target as HTMLInputElement).value);
  form.mastery_score = Number.isFinite(numeric) ? numeric : 0;
}

function textOrNull(value: string): string | null {
  return value.trim() === '' ? null : value;
}

function buildPayload(): QuestionWritePayload {
  return {
    subject: form.subject as Subject,
    question_type: form.question_type,
    content_md: form.content_md,
    content_svg: textOrNull(form.content_svg),
    content_images: form.content_images,
    error_type: form.error_type === '' ? null : form.error_type,
    error_note: textOrNull(form.error_note),
    key_idea_md: textOrNull(form.key_idea_md),
    key_idea_svg: textOrNull(form.key_idea_svg),
    standard_answer_md: textOrNull(form.standard_answer_md),
    standard_answer_svg: textOrNull(form.standard_answer_svg),
    answer_images: form.answer_images,
    source: textOrNull(form.source),
    mastery_score: Number.isFinite(form.mastery_score) ? form.mastery_score : 0,
    minor_ids: [...form.minor_ids],
  };
}

function validate(): string | null {
  if (!form.subject) return '请选择科目';
  if (!form.question_type) return '请选择题型';
  if (!isValidQuestionType(form.subject, form.question_type)) return '题型与科目不匹配，请重新选择';
  if (!form.content_md.trim() && !form.content_svg.trim() && form.content_images.length === 0) {
    return '题干内容不能为空：Markdown、SVG 源码或图片至少提供一项';
  }
  return null;
}

async function save(): Promise<void> {
  const problem = validate();
  if (problem) {
    formError.value = problem;
    toast.warn('请检查表单', problem);
    return;
  }
  if (deletedWarning.value) {
    toast.warn('题目在回收站中', '请先去回收站恢复该题目，再编辑内容');
    return;
  }

  saving.value = true;
  formError.value = '';
  try {
    const payload = buildPayload();
    const saved = isEdit.value
      ? await api.updateQuestion(questionId.value, payload)
      : await api.createQuestion(payload);
    toast.success(isEdit.value ? '错题已保存' : '错题已创建', `${saved.subject} · ${saved.question_type}`);
    void router.push(`/questions/${encodeURIComponent(saved.id)}`);
  } catch (error) {
    const message = errorMessage(error);
    formError.value = message;
    toast.error('保存失败', message);
  } finally {
    saving.value = false;
  }
}

function goBack(): void {
  if (isEdit.value && questionId.value) {
    void router.push(`/questions/${encodeURIComponent(questionId.value)}`);
  } else {
    void router.push('/');
  }
}
</script>

<template>
  <div>
    <div class="page-head">
      <div>
        <h1>
          <i class="fa-solid" :class="isEdit ? 'fa-pen' : 'fa-plus'"></i>
          {{ isEdit ? '编辑错题' : '录入错题' }}
        </h1>
        <p>右侧实时预览 KaTeX 公式（含 mhchem 扩展）与经 DOMPurify 净化的 SVG；图片上传前自动压缩为 WebP。</p>
      </div>
      <div class="page-head-actions">
        <rizui_button text="返回" l-icon="fa-solid fa-arrow-left" @click="goBack" />
        <rizui_button
          text="从 MD 模板导入"
          l-icon="fa-solid fa-file-import"
          :disabled="loading || deletedWarning"
          @click="mdImportOpen = true"
        />
        <rizui_button
          :text="isEdit ? '保存修改' : '保存错题'"
          l-icon="fa-solid fa-floppy-disk"
          primary
          :disabled="saving || loading || deletedWarning"
          @click="save"
        />
      </div>
    </div>

    <rizui_infobox v-if="loadError" type="error" :text="`加载题目失败：${loadError}`" />
    <rizui_infobox
      v-if="deletedWarning"
      type="warn"
      text="该题目当前在回收站中，不能直接编辑。请先到「回收站」恢复后再编辑。"
    />
    <rizui_infobox v-if="formError" type="error" :text="formError" />
    <div v-if="loading" class="mb-panel mb-muted">
      <i class="fa-solid fa-spinner fa-spin"></i> 正在加载题目…
    </div>

    <div v-if="!loading && !loadError" class="edit-layout">
      <div>
        <rizui_card title="基本信息" icon="fa-solid fa-circle-info">
          <div class="form-grid-2">
            <div class="mb-field">
              <label class="mb-field-label"><i class="fa-solid fa-book"></i> 科目 <span class="req">*</span></label>
              <rizui_dropdown v-model="form.subject" :options="subjectOptions" />
            </div>
            <div class="mb-field">
              <label class="mb-field-label"><i class="fa-solid fa-list-check"></i> 题型 <span class="req">*</span></label>
              <rizui_dropdown v-model="form.question_type" :options="questionTypeOptions" />
            </div>
            <div class="mb-field">
              <label class="mb-field-label"><i class="fa-solid fa-circle-exclamation"></i> 错因</label>
              <rizui_dropdown v-model="form.error_type" :options="errorTypeOptions" />
            </div>
            <div class="mb-field">
              <label class="mb-field-label"><i class="fa-solid fa-file-lines"></i> 来源</label>
              <rizui_text v-model="form.source" placeholder="如：2026 模拟卷 / 人教版必修一 P32" />
            </div>
            <div class="mb-field">
              <label class="mb-field-label"><i class="fa-solid fa-chart-line"></i> 掌握度</label>
              <input
                class="mb-input"
                type="number"
                step="0.5"
                :value="form.mastery_score"
                aria-label="掌握度"
                @input="onMasteryInput"
              />
              <span class="mb-field-hint">新建默认 0；可在题目详情或批改确认卡中手动调整。</span>
            </div>
            <div class="mb-field" style="grid-column: 1 / -1">
              <KnowledgeSelector v-model="form.minor_ids" :subject="form.subject" />
            </div>
          </div>
        </rizui_card>

        <rizui_card title="题干" icon="fa-solid fa-file-pen" desc="Markdown / SVG / 位图至少提供一项">
          <div class="form-stack">
            <div class="mb-field">
              <div class="form-block-title">
                <i class="fa-solid fa-at"></i> 题干 Markdown
              </div>
              <rizui_text
                v-model="form.content_md"
                plaintext
                placeholder="例如：已知函数 $f(x)=x^2-2x$，求其在区间 $[0,3]$ 上的单调性。化学方程式可写 $\\ce{2Na + 2H2O -> 2NaOH + H2}$。"
              />
              <span class="mb-field-hint">
                行内公式 <code>$...$</code>、块级公式 <code>$$...$$</code>；化学用 <code>$\\ce{...}$</code>，单位用 <code>$\\pu{...}$</code>。
              </span>
            </div>
            <div class="mb-field">
              <div class="form-block-title">
                <i class="fa-solid fa-draw-polygon"></i> 题干 SVG 源码（可选）
              </div>
              <rizui_text
                v-model="form.content_svg"
                plaintext
                placeholder='<svg viewBox="0 0 400 240">...</svg>（数学 / 物理矢量图形优先使用规范 SVG）'
              />
              <span class="mb-field-hint">渲染前经 DOMPurify 净化（禁止 script / foreignObject / 事件属性）。</span>
            </div>
            <div class="mb-field">
              <div class="form-block-title">
                <i class="fa-solid fa-image"></i> 题干图片（可选）
              </div>
              <ImageUploader
                v-model="form.content_images"
                kind="question_image"
                hint="上传前自动用 Canvas 压缩为 WebP（长边不超过 1600px），存入 assets BLOB 表并按 sha256 去重。"
              />
            </div>
          </div>
        </rizui_card>

        <rizui_card title="关键思路与标准答案" icon="fa-solid fa-lightbulb">
          <div class="form-stack">
            <div class="mb-field">
              <div class="form-block-title"><i class="fa-solid fa-lightbulb"></i> 关键思路 Markdown</div>
              <rizui_text v-model="form.key_idea_md" plaintext placeholder="破题方向 / 用到的模型与公式 / 关键步骤…" />
            </div>
            <div class="mb-field">
              <div class="form-block-title"><i class="fa-solid fa-draw-polygon"></i> 关键思路 SVG（可选）</div>
              <rizui_text v-model="form.key_idea_svg" plaintext placeholder="<svg viewBox=…>" />
            </div>
            <div class="mb-field">
              <div class="form-block-title"><i class="fa-solid fa-check-double"></i> 标准答案 Markdown</div>
              <rizui_text v-model="form.standard_answer_md" plaintext placeholder="完整标准答案与推导过程…" />
            </div>
            <div class="mb-field">
              <div class="form-block-title"><i class="fa-solid fa-draw-polygon"></i> 标准答案 SVG（可选）</div>
              <rizui_text v-model="form.standard_answer_svg" plaintext placeholder="<svg viewBox=…>" />
            </div>
            <div class="mb-field">
              <div class="form-block-title"><i class="fa-solid fa-image"></i> 答案图片（可选）</div>
              <ImageUploader v-model="form.answer_images" kind="answer_image" />
            </div>
            <div class="mb-field">
              <div class="form-block-title"><i class="fa-solid fa-note-sticky"></i> 错因备注（可选）</div>
              <rizui_text v-model="form.error_note" plaintext placeholder="如：分类讨论漏解 / 符号出错…" />
            </div>
          </div>
        </rizui_card>
      </div>

      <div class="edit-preview">
        <rizui_card
          title="实时预览"
          desc="KaTeX + mhchem 公式、DOMPurify 净化 SVG、上传压缩后的 WebP 题图"
          icon="fa-solid fa-eye"
        >
          <div style="max-height: calc(100vh - 220px); overflow-y: auto; padding-right: 4px">
            <div class="preview-section">
              <div class="preview-section-title"><i class="fa-solid fa-file-pen"></i> 题干</div>
              <QuestionContent
                :md="form.content_md"
                :svg="form.content_svg"
                :images="form.content_images"
              />
              <div
                v-if="!form.content_md.trim() && !form.content_svg.trim() && form.content_images.length === 0"
                class="mb-muted"
              >
                （题干预览将显示在这里）
              </div>
            </div>
            <div class="mb-divider"></div>
            <div class="preview-section">
              <div class="preview-section-title"><i class="fa-solid fa-lightbulb"></i> 关键思路</div>
              <QuestionContent :md="form.key_idea_md" :svg="form.key_idea_svg" />
              <div v-if="!form.key_idea_md.trim() && !form.key_idea_svg.trim()" class="mb-muted">（未填写）</div>
            </div>
            <div class="mb-divider"></div>
            <div class="preview-section">
              <div class="preview-section-title"><i class="fa-solid fa-check-double"></i> 标准答案</div>
              <QuestionContent
                :md="form.standard_answer_md"
                :svg="form.standard_answer_svg"
                :images="form.answer_images"
              />
              <div
                v-if="!form.standard_answer_md.trim() && !form.standard_answer_svg.trim() && form.answer_images.length === 0"
                class="mb-muted"
              >
                （未填写）
              </div>
            </div>
            <template v-if="form.error_note.trim()">
              <div class="mb-divider"></div>
              <div class="preview-section">
                <div class="preview-section-title"><i class="fa-solid fa-note-sticky"></i> 错因备注</div>
                <MathMarkdown :source="form.error_note" />
              </div>
            </template>
          </div>
        </rizui_card>

        <div class="mb-row" style="justify-content: flex-end; margin-top: 4px">
          <rizui_button text="取消" :disabled="saving" @click="goBack" />
          <rizui_button
            :text="isEdit ? '保存修改' : '保存错题'"
            l-icon="fa-solid fa-floppy-disk"
            primary
            :disabled="saving || deletedWarning"
            @click="save"
          />
        </div>
      </div>
    </div>

    <MdImportDialog v-model:show="mdImportOpen" @apply="applyMdImport" />
  </div>
</template>
