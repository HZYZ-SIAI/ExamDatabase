<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { rizui_button, rizui_code, rizui_dialog, rizui_infobox } from 'riz-ui';
import {
  buildMdImportApplyPayload,
  parseQuestionImportMarkdown,
  type MdImportApplyPayload,
  type MdImportCreateChoice,
  type MdImportParseResult,
} from '@shared/md-import';
import { api } from '@/api/client';
import QuestionContent from '@/components/QuestionContent.vue';
import { knowledgeStore, loadKnowledge } from '@/stores/knowledge';
import { toast } from '@/stores/toasts';
import { downloadBlob } from '@/utils/export-markdown';
import { errorMessage } from '@/utils/format';

const props = defineProps<{
  show: boolean;
}>();

const emit = defineEmits<{
  'update:show': [value: boolean];
  apply: [payload: MdImportApplyPayload];
}>();

const markdownText = ref('');
const parsed = ref<MdImportParseResult | null>(null);
const parsing = ref(false);
const applying = ref(false);
const createChoices = reactive<Record<string, MdImportCreateChoice>>({});

const skillContent = ref('');
const skillFilename = ref('mistakebook-md-import-skill.md');
const skillLoading = ref(false);
const skillError = ref('');
const skillExpanded = ref(false);

const skillChars = computed(() => skillContent.value.length);
const selectedCreateRequests = computed(() => {
  const result = parsed.value;
  if (!result) return [];
  return result.create_requests.filter((item) => createChoices[item.key] === 'create');
});
const canApply = computed(() => Boolean(parsed.value?.ok) && !applying.value);
const applyButtonText = computed(() => {
  if (applying.value) return '正在导入…';
  const createCount = selectedCreateRequests.value.length;
  return createCount > 0 ? `填入表单并创建 ${createCount} 个细类` : '填入表单';
});

async function ensureSkillLoaded(): Promise<void> {
  if (skillContent.value || skillLoading.value) return;
  skillLoading.value = true;
  skillError.value = '';
  try {
    const response = await api.getMdImportSkill();
    skillContent.value = response.content ?? '';
    skillFilename.value = response.filename || 'mistakebook-md-import-skill.md';
  } catch (error) {
    skillError.value = errorMessage(error);
  } finally {
    skillLoading.value = false;
  }
}

watch(
  () => props.show,
  (show) => {
    if (!show) return;
    void ensureSkillLoaded();
    void loadKnowledge();
  },
  { immediate: true },
);

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 兼容非安全上下文：回退 execCommand
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', 'true');
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    textarea.style.top = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    textarea.remove();
    return ok;
  } catch {
    return false;
  }
}

async function copySkill(): Promise<void> {
  if (!skillContent.value) return;
  if (await copyTextToClipboard(skillContent.value)) {
    toast.success('Skill 已复制', '发给网页版 AI，让它按规范生成错题 Markdown');
  } else {
    skillExpanded.value = true;
    toast.warn('复制失败', '已展开 Skill 预览：可点击代码块右上角复制，或下载 .md 文件');
  }
}

function downloadSkill(): void {
  if (!skillContent.value) return;
  const blob = new Blob([skillContent.value], { type: 'text/markdown;charset=utf-8' });
  downloadBlob(blob, skillFilename.value);
  toast.success('Skill 已下载', skillFilename.value);
}

function resetResult(): void {
  parsed.value = null;
  for (const key of Object.keys(createChoices)) delete createChoices[key];
}

function clearAll(): void {
  markdownText.value = '';
  resetResult();
}

function setChoice(key: string, choice: MdImportCreateChoice): void {
  createChoices[key] = choice;
}

async function parseMd(): Promise<void> {
  if (!markdownText.value.trim()) {
    toast.warn('请先粘贴 AI 生成的 Markdown 内容');
    return;
  }
  parsing.value = true;
  try {
    if (!knowledgeStore.listing) await loadKnowledge();
    if (!knowledgeStore.listing) {
      toast.warn('知识点体系尚未加载完成', knowledgeStore.error || '请稍后重试');
      return;
    }
    const result = parseQuestionImportMarkdown(markdownText.value, knowledgeStore.listing);
    parsed.value = result;
    for (const key of Object.keys(createChoices)) delete createChoices[key];
    for (const item of result.create_requests) {
      createChoices[item.key] = item.explicit_create ? 'create' : 'skip';
    }
    if (!result.ok) {
      toast.warn('Markdown 解析存在需修正的问题', result.errors[0] ?? '请查看解析结果');
    } else if (result.create_requests.length > 0) {
      toast.info('解析成功，请确认新细类', `${result.create_requests.length} 个 create：请求需选择创建或留空`);
    } else {
      toast.success('Markdown 解析成功', '可核对预览后填入表单');
    }
  } catch (error) {
    toast.error('解析 Markdown 失败', errorMessage(error));
  } finally {
    parsing.value = false;
  }
}

async function applyImport(): Promise<void> {
  const result = parsed.value;
  if (!result || !result.ok || applying.value) return;
  applying.value = true;
  const createdMinorIds: number[] = [];
  try {
    for (const item of selectedCreateRequests.value) {
      const response = await api.createMinorTag({
        major_id: item.major_id,
        name: item.name,
        approved_by_user: true,
      });
      if (!response.created || !response.minor) {
        throw new Error(
          `细类「${item.name}」未直接创建（可能已存在或进入待确认），请重试或改选「留空，手动选择」`,
        );
      }
      createdMinorIds.push(response.minor.id);
    }
    if (createdMinorIds.length > 0) await loadKnowledge(true);
    const payload = buildMdImportApplyPayload(result, createdMinorIds);
    emit('apply', payload);
    if (createdMinorIds.length > 0) {
      toast.success('已创建细类并填入表单', `新建 ${createdMinorIds.length} 个细类；请核对表单后保存`);
    } else {
      toast.success('已填入表单', '请核对各字段后点击保存；导入不会自动保存');
    }
    markdownText.value = '';
    resetResult();
    emit('update:show', false);
  } catch (error) {
    toast.error('填入表单失败', errorMessage(error));
    if (createdMinorIds.length > 0) await loadKnowledge(true);
  } finally {
    applying.value = false;
  }
}

function close(): void {
  if (applying.value) return;
  emit('update:show', false);
}

function onShowChange(value: boolean): void {
  if (!value) close();
  else emit('update:show', true);
}
</script>

<template>
  <rizui_dialog
    :show="show"
    title="从 Markdown 模板导入错题"
    icon="fa-solid fa-file-import"
    width="min(940px, 94vw)"
    @update:show="onShowChange"
  >
    <div class="md-import-body">
      <rizui_infobox
        type="info"
        text="适用场景：网页版 AI 无法加载 MistakeBook MCP 时，把下方专用 Skill 发给 AI 生成符合格式的错题 Markdown；粘贴回本对话框解析并确认后，自动填入当前错题表单（不会自动保存）。"
      />

      <section class="md-import-section">
        <div class="md-import-step-title">
          <span class="md-import-step-badge">1</span> 复制或下载专用 Skill 发给网页版 AI
        </div>
        <p class="md-import-desc">
          此 Skill 由 MistakeBook 按当前数据库动态生成，已写入不可自定义的固定规则：6 科对应题型、5 个错因、全部锁定大类与当前所有细类；AI 遇到没有的细类时只能输出
          <code>create：细类名称</code>，由你在下方确认「创建该细类并选中」或「留空，手动选择」。
        </p>
        <div class="mb-row md-import-skill-actions">
          <rizui_button
            text="复制 Skill"
            l-icon="fa-solid fa-copy"
            primary
            :disabled="skillLoading || !skillContent"
            @click="copySkill"
          />
          <rizui_button
            text="下载 Skill (.md)"
            l-icon="fa-solid fa-download"
            :disabled="skillLoading || !skillContent"
            @click="downloadSkill"
          />
          <rizui_button
            :text="skillExpanded ? '收起 Skill 预览' : '查看 Skill 全文'"
            l-icon="fa-solid fa-eye"
            :disabled="skillLoading || !skillContent"
            @click="skillExpanded = !skillExpanded"
          />
          <span v-if="skillContent" class="mb-muted md-import-skill-meta">
            {{ skillFilename }} · {{ skillChars }} 字符
          </span>
          <span v-else-if="skillLoading" class="mb-muted">
            <i class="fa-solid fa-spinner fa-spin"></i> 正在生成 Skill…
          </span>
        </div>
        <rizui_infobox v-if="skillError" type="error" :text="`加载 Skill 失败：${skillError}`" />
        <rizui_button
          v-if="skillError"
          text="重新加载 Skill"
          l-icon="fa-solid fa-rotate"
          @click="ensureSkillLoaded"
        />
        <rizui_code
          v-if="skillExpanded && skillContent"
          block
          lang="markdown"
          :code="skillContent"
          height="240px"
        />
      </section>

      <section class="md-import-section">
        <div class="md-import-step-title">
          <span class="md-import-step-badge">2</span> 粘贴 AI 生成的错题 Markdown 并解析
        </div>
        <textarea
          v-model="markdownText"
          class="mb-input md-import-textarea"
          rows="9"
          spellcheck="false"
          placeholder="把 AI 生成的整段 Markdown 粘贴到这里，然后点击「解析 Markdown」。&#10;示例开头：&#10;## 基本信息&#10;- 科目：数学&#10;- 题型：解答题&#10;..."
        ></textarea>
        <div class="mb-row md-import-parse-actions">
          <rizui_button
            text="解析 Markdown"
            l-icon="fa-solid fa-wand-magic-sparkles"
            primary
            :disabled="parsing || !markdownText.trim()"
            @click="parseMd"
          />
          <rizui_button
            text="清空"
            l-icon="fa-solid fa-eraser"
            :disabled="!markdownText && !parsed"
            @click="clearAll"
          />
          <span class="mb-field-hint" style="margin-top: 0">
            支持整段被 ```markdown 包裹的输出；SVG 写在对应章节内的 ```svg 代码块中；知识点格式
            <code>科目 &gt; 大类 &gt; 细类</code>。
          </span>
        </div>
      </section>

      <template v-if="parsed">
        <section class="md-import-section">
          <div class="md-import-step-title">
            <span class="md-import-step-badge">3</span> 解析结果预览
          </div>

          <div v-if="parsed.errors.length > 0" class="md-import-issues is-error">
            <div class="md-import-issues-title">
              <i class="fa-solid fa-circle-xmark"></i> 需要修正后才能填入表单
            </div>
            <ul>
              <li v-for="(message, index) in parsed.errors" :key="`err-${index}`">{{ message }}</li>
            </ul>
          </div>
          <div v-if="parsed.warnings.length > 0" class="md-import-issues is-warn">
            <div class="md-import-issues-title">
              <i class="fa-solid fa-triangle-exclamation"></i> 提示（不影响继续导入）
            </div>
            <ul>
              <li v-for="(message, index) in parsed.warnings" :key="`warn-${index}`">{{ message }}</li>
            </ul>
          </div>

          <div class="md-import-summary-grid">
            <div class="md-import-summary-item">
              <span class="info-label">科目</span>
              <span class="info-value">{{ parsed.subject ?? (parsed.raw_subject || '（未识别）') }}</span>
            </div>
            <div class="md-import-summary-item">
              <span class="info-label">题型</span>
              <span class="info-value">{{ parsed.question_type || (parsed.raw_question_type || '（未识别）') }}</span>
            </div>
            <div class="md-import-summary-item">
              <span class="info-label">错因</span>
              <span class="info-value">{{ parsed.error_type ?? '未归类' }}</span>
            </div>
            <div class="md-import-summary-item">
              <span class="info-label">来源</span>
              <span class="info-value">{{ parsed.source || '（未填写）' }}</span>
            </div>
          </div>

          <div v-if="parsed.error_note" class="md-import-summary-item" style="margin-bottom: 8px">
            <span class="info-label">错因备注</span>
            <span class="info-value">{{ parsed.error_note }}</span>
          </div>

          <div class="md-import-tags-row">
            <span class="info-label">已匹配知识点</span>
            <div class="md-import-tags-list">
              <span v-for="tag in parsed.matched_tags" :key="tag.minor_id" class="mb-chip is-tag">
                {{ tag.subject }} · {{ tag.major_name }} / {{ tag.minor_name }}
              </span>
              <span v-if="parsed.matched_tags.length === 0" class="mb-muted">无（可在表单中手动选择）</span>
            </div>
          </div>

          <div class="preview-section-title" style="margin-top: 10px">题干预览（KaTeX + SVG）</div>
          <div class="md-import-preview-box">
            <QuestionContent
              v-if="parsed.content_md || parsed.content_svg"
              :md="parsed.content_md"
              :svg="parsed.content_svg"
              :images="[]"
            />
            <div v-else class="mb-muted">（题干为空）</div>
          </div>
          <div class="md-import-filled-summary">
            <span class="mb-chip is-plain">题干 SVG：{{ parsed.content_svg ? '有' : '无' }}</span>
            <span class="mb-chip is-plain">
              关键思路：{{ parsed.key_idea_md || parsed.key_idea_svg ? '有' : '无' }}
            </span>
            <span class="mb-chip is-plain">关键思路 SVG：{{ parsed.key_idea_svg ? '有' : '无' }}</span>
            <span class="mb-chip is-plain">
              标准答案：{{ parsed.standard_answer_md || parsed.standard_answer_svg ? '有' : '无' }}
            </span>
            <span class="mb-chip is-plain">标准答案 SVG：{{ parsed.standard_answer_svg ? '有' : '无' }}</span>
            <span v-if="typeof parsed.mastery_score === 'number'" class="mb-chip is-mastery">
              掌握度：{{ parsed.mastery_score }}
            </span>
          </div>
        </section>

        <section v-if="parsed.create_requests.length > 0" class="md-import-section md-import-create-panel">
          <div class="md-import-step-title">
            <span class="md-import-step-badge is-warn">!</span>
            发现 {{ parsed.create_requests.length }} 个新细类请求（create：）— 请选择处理方式
          </div>
          <p class="md-import-desc">
            以下细类在当前知识点库中不存在。选择「创建该细类并选中」会在对应大类下新建细类并自动挂到本题；
            选择「留空，手动选择」则不创建，导入后可在表单的知识点选择器中手动挑选。
          </p>
          <div v-for="item in parsed.create_requests" :key="item.key" class="md-import-create-item">
            <div class="mb-grow">
              <div class="md-import-create-target">
                <span class="mb-chip is-subject">{{ item.subject }}</span>
                <span class="md-import-create-major">{{ item.major_name }}</span>
                <i class="fa-solid fa-arrow-right md-import-create-arrow"></i>
                <strong>{{ item.name }}</strong>
              </div>
              <div class="md-import-create-meta">
                {{
                  item.explicit_create
                    ? 'AI 以 create： 标记的新细类'
                    : '未匹配已有细类且未写 create：（建议核对，也可按新细类创建或留空）'
                }}
                <span class="md-import-create-raw">原行：{{ item.source_line }}</span>
              </div>
            </div>
            <div class="md-import-choices">
              <button
                type="button"
                class="md-choice-btn"
                :class="{ 'is-active': createChoices[item.key] === 'create' }"
                @click="setChoice(item.key, 'create')"
              >
                <i class="fa-solid fa-plus"></i> 创建该细类并选中
              </button>
              <button
                type="button"
                class="md-choice-btn"
                :class="{ 'is-active': createChoices[item.key] === 'skip' }"
                @click="setChoice(item.key, 'skip')"
              >
                <i class="fa-solid fa-minus"></i> 留空，手动选择
              </button>
            </div>
          </div>
        </section>
      </template>
    </div>

    <template #footer>
      <div class="md-import-footer">
        <span class="mb-muted md-import-footer-hint">
          导入仅填入表单文本字段与知识点，不会自动保存；图片请手动上传，掌握度可在表单调整。
        </span>
        <div class="mb-row">
          <rizui_button text="关闭" :disabled="applying" @click="close" />
          <rizui_button
            :text="applyButtonText"
            l-icon="fa-solid fa-file-import"
            primary
            :disabled="!canApply"
            @click="applyImport"
          />
        </div>
      </div>
    </template>
  </rizui_dialog>
</template>
