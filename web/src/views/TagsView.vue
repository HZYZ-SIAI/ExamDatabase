<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { rizui_button, rizui_card, rizui_dialog, rizui_infobox, rizui_text } from 'riz-ui';
import { SUBJECTS, type Subject } from '@shared/constants';
import { api } from '@/api/client';
import type { MajorCategoryView, MinorCategoryView, PendingTagApproval } from '@/api/types';
import { liveState, resolveApproval } from '@/stores/events';
import { knowledgeStore, loadKnowledge } from '@/stores/knowledge';
import { toast } from '@/stores/toasts';
import { createdByLabel, errorMessage, formatDateTime } from '@/utils/format';

const activeSubject = ref<Subject>('语文');
const search = ref('');
const approvalBusyId = ref<string | null>(null);

const currentSubject = computed(() => {
  const subjects = knowledgeStore.listing?.subjects ?? [];
  return subjects.find((item) => item.subject === activeSubject.value) ?? subjects[0] ?? null;
});

const majorsByBook = computed<Array<{ book: string; majors: MajorCategoryView[] }>>(() => {
  const subject = currentSubject.value;
  if (!subject) return [];
  const keyword = search.value.trim().toLowerCase();
  const groups: Array<{ book: string; majors: MajorCategoryView[] }> = [];
  for (const major of subject.majors) {
    if (keyword) {
      const majorMatch =
        major.name.toLowerCase().includes(keyword) || major.book_label.toLowerCase().includes(keyword);
      const minorMatch = major.minors.some((minor) => minor.name.toLowerCase().includes(keyword));
      if (!majorMatch && !minorMatch) continue;
    }
    const book = major.book_label || '通用 / 能力模块';
    let group = groups.find((item) => item.book === book);
    if (!group) {
      group = { book, majors: [] };
      groups.push(group);
    }
    group.majors.push(major);
  }
  return groups;
});

function visibleMinors(major: MajorCategoryView): MinorCategoryView[] {
  const keyword = search.value.trim().toLowerCase();
  if (!keyword) return major.minors;
  if (major.name.toLowerCase().includes(keyword) || major.book_label.toLowerCase().includes(keyword)) {
    return major.minors;
  }
  const filtered = major.minors.filter((minor) => minor.name.toLowerCase().includes(keyword));
  return filtered.length > 0 ? filtered : major.minors;
}

onMounted(() => {
  void loadKnowledge(true);
});

function refresh(): void {
  void loadKnowledge(true).then(() => toast.info('知识点体系已刷新'));
}

async function actApproval(approval: PendingTagApproval, decision: 'approve' | 'reject'): Promise<void> {
  if (approvalBusyId.value !== null) return;
  approvalBusyId.value = approval.id;
  try {
    await resolveApproval(approval.id, decision);
  } finally {
    approvalBusyId.value = null;
  }
}

// ── 新增 / 重命名细类 ─────────────────────────────────────────────────────
const minorDialog = reactive({
  open: false,
  mode: 'create' as 'create' | 'rename',
  majorId: 0,
  majorName: '',
  minorId: 0,
  name: '',
  error: '',
  busy: false,
});

function openCreateMinor(major: MajorCategoryView): void {
  Object.assign(minorDialog, {
    open: true,
    mode: 'create',
    majorId: major.id,
    majorName: major.name,
    minorId: 0,
    name: '',
    error: '',
    busy: false,
  });
}

function openRenameMinor(major: MajorCategoryView, minor: MinorCategoryView): void {
  Object.assign(minorDialog, {
    open: true,
    mode: 'rename',
    majorId: major.id,
    majorName: major.name,
    minorId: minor.id,
    name: minor.name,
    error: '',
    busy: false,
  });
}

function closeMinorDialog(): void {
  if (minorDialog.busy) return;
  minorDialog.open = false;
}

function onMinorDialogShow(value: boolean): void {
  if (!value) closeMinorDialog();
}

async function submitMinorDialog(): Promise<void> {
  const name = minorDialog.name.trim();
  if (!name) {
    minorDialog.error = '请输入细类名称';
    return;
  }
  minorDialog.busy = true;
  minorDialog.error = '';
  try {
    if (minorDialog.mode === 'create') {
      const result = await api.createMinorTag({
        major_id: minorDialog.majorId,
        name,
        approved_by_user: true,
      });
      if (!result.created) throw new Error('服务端未直接创建细类（已转为待确认申请）');
      toast.success('已新增细类', `${minorDialog.majorName} / ${name}`);
    } else {
      await api.renameMinorTag(minorDialog.minorId, name);
      toast.success('细类已重命名', name);
    }
    minorDialog.open = false;
    await loadKnowledge(true);
  } catch (error) {
    minorDialog.error = errorMessage(error);
  } finally {
    minorDialog.busy = false;
  }
}

// ── 合并细类 ─────────────────────────────────────────────────────────────
const mergeDialog = reactive({
  open: false,
  sourceId: 0,
  sourceName: '',
  majorName: '',
  targetId: 0,
  targetOptions: [] as Array<{ value: number; label: string }>,
  error: '',
  busy: false,
});

function openMerge(major: MajorCategoryView, minor: MinorCategoryView): void {
  const options = major.minors
    .filter((item) => item.id !== minor.id)
    .map((item) => ({ value: item.id, label: `${item.name}（${item.question_count} 题）` }));
  if (options.length === 0) {
    toast.warn('无法合并', '该大类下没有其它细类可作为合并目标');
    return;
  }
  Object.assign(mergeDialog, {
    open: true,
    sourceId: minor.id,
    sourceName: minor.name,
    majorName: major.name,
    targetId: options[0]?.value ?? 0,
    targetOptions: options,
    error: '',
    busy: false,
  });
}

function closeMergeDialog(): void {
  if (mergeDialog.busy) return;
  mergeDialog.open = false;
}

function onMergeDialogShow(value: boolean): void {
  if (!value) closeMergeDialog();
}

function onMergeTargetChange(event: Event): void {
  mergeDialog.targetId = Number((event.target as HTMLSelectElement).value);
}

async function submitMerge(): Promise<void> {
  if (!mergeDialog.targetId) {
    mergeDialog.error = '请选择要合并到的目标细类';
    return;
  }
  mergeDialog.busy = true;
  mergeDialog.error = '';
  try {
    const result = await api.mergeMinorTag(mergeDialog.sourceId, mergeDialog.targetId);
    toast.success(
      '细类已合并去重',
      `「${mergeDialog.sourceName}」→「${result.target.name}」· 新增关联 ${result.merged_links} 条，移除源关联 ${result.removed_source_links} 条`,
    );
    mergeDialog.open = false;
    await loadKnowledge(true);
  } catch (error) {
    mergeDialog.error = errorMessage(error);
  } finally {
    mergeDialog.busy = false;
  }
}

// ── 删除未使用细类 ───────────────────────────────────────────────────────
const deleteDialog = reactive({
  open: false,
  minorId: 0,
  minorName: '',
  majorName: '',
  error: '',
  busy: false,
});

function openDeleteMinor(major: MajorCategoryView, minor: MinorCategoryView): void {
  if (minor.question_count > 0) {
    toast.warn('该细类仍被题目引用', `有 ${minor.question_count} 道题使用它，请先用「合并」把它并到其它细类`);
    return;
  }
  Object.assign(deleteDialog, {
    open: true,
    minorId: minor.id,
    minorName: minor.name,
    majorName: major.name,
    error: '',
    busy: false,
  });
}

function closeDeleteDialog(): void {
  if (deleteDialog.busy) return;
  deleteDialog.open = false;
}

function onDeleteDialogShow(value: boolean): void {
  if (!value) closeDeleteDialog();
}

async function submitDeleteMinor(): Promise<void> {
  deleteDialog.busy = true;
  deleteDialog.error = '';
  try {
    await api.deleteMinorTag(deleteDialog.minorId);
    toast.success('已删除未使用的细类', `${deleteDialog.majorName} / ${deleteDialog.minorName}`);
    deleteDialog.open = false;
    await loadKnowledge(true);
  } catch (error) {
    deleteDialog.error = errorMessage(error);
  } finally {
    deleteDialog.busy = false;
  }
}
</script>

<template>
  <div>
    <div class="page-head">
      <div>
        <h1><i class="fa-solid fa-tags"></i> 知识点管理</h1>
        <p>大类由数据库触发器严格锁定（is_locked = 1，只读）；细类支持新增、重命名、合并去重与未引用删除。</p>
      </div>
      <div class="page-head-actions">
        <rizui_button text="刷新" l-icon="fa-solid fa-rotate" @click="refresh" />
      </div>
    </div>

    <rizui_card
      v-if="liveState.approvals.length > 0"
      :title="`待确认的新增细类申请（${liveState.approvals.length}）`"
      icon="fa-solid fa-bell"
      desc="AI 申请新建细类必须经用户确认才会创建（created_by = ai_approved）；同名细类已存在时自动复用。"
    >
      <div v-for="approval in liveState.approvals" :key="approval.id" class="approval-card">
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
          <div class="mb-muted" style="margin-top: 4px">申请时间：{{ formatDateTime(approval.created_at) }}</div>
        </div>
        <div class="approval-actions">
          <rizui_button
            text="批准新建"
            l-icon="fa-solid fa-check"
            primary
            :disabled="approvalBusyId !== null"
            @click="actApproval(approval, 'approve')"
          />
          <rizui_button
            text="驳回"
            l-icon="fa-solid fa-xmark"
            danger
            :disabled="approvalBusyId !== null"
            @click="actApproval(approval, 'reject')"
          />
        </div>
      </div>
    </rizui_card>

    <div class="mb-panel">
      <div class="mb-row" style="align-items: flex-end; gap: 12px">
        <div class="mb-field mb-grow" style="max-width: 420px">
          <label class="mb-field-label"><i class="fa-solid fa-magnifying-glass"></i> 搜索大类 / 细类</label>
          <rizui_text v-model="search" placeholder="输入名称筛选，如：导数 / 单调性 / 函数…" />
        </div>
        <span class="mb-muted" style="padding-bottom: 8px">
          共 {{ knowledgeStore.listing ? knowledgeStore.listing.subjects.reduce((sum, item) => sum + item.majors.length, 0) : 0 }}
          个锁定大类；当前科目 {{ currentSubject?.majors.length ?? 0 }} 个
        </span>
      </div>
      <div class="subject-tabs" style="margin-top: 12px; margin-bottom: 0">
        <button
          v-for="subject in SUBJECTS"
          :key="subject"
          type="button"
          class="subject-tab"
          :class="{ 'is-active': activeSubject === subject }"
          @click="activeSubject = subject"
        >
          <i class="fa-solid fa-book"></i>{{ subject }}
        </button>
      </div>
    </div>

    <rizui_infobox v-if="knowledgeStore.error" type="error" :text="`加载知识点失败：${knowledgeStore.error}`" />
    <div v-if="knowledgeStore.loading && !knowledgeStore.listing" class="mb-panel mb-muted">
      <i class="fa-solid fa-spinner fa-spin"></i> 正在加载知识点体系…
    </div>

    <template v-if="knowledgeStore.listing">
      <div v-if="majorsByBook.length === 0" class="mb-panel mb-empty">
        <i class="fa-solid fa-tags"></i>
        <strong>没有匹配的知识点</strong>
        <span>试试清空搜索词，或切换科目。</span>
      </div>
      <div v-for="group in majorsByBook" :key="group.book" class="book-group">
        <h2 class="book-group-title"><i class="fa-solid fa-book-open"></i>{{ group.book }}</h2>
        <div class="major-grid">
          <div v-for="major in group.majors" :key="major.id" class="major-card">
            <div class="major-card-head">
              <div class="major-card-title">
                {{ major.name }}
                <span class="major-lock" title="大类锁定：数据库触发器与 API 双重禁止新增 / 修改 / 删除">
                  <i class="fa-solid fa-lock"></i> 大类锁定
                </span>
              </div>
              <rizui_button
                text="新增细类"
                l-icon="fa-solid fa-plus"
                @click="openCreateMinor(major)"
              />
            </div>
            <div class="minor-list">
              <div v-for="minor in visibleMinors(major)" :key="minor.id" class="minor-row">
                <span class="minor-row-name" :title="`${minor.name} · ${createdByLabel(minor.created_by)}`">
                  {{ minor.name }}
                </span>
                <span class="minor-row-count">{{ minor.question_count }} 题</span>
                <div class="minor-actions">
                  <button
                    type="button"
                    class="mb-icon-btn"
                    title="重命名细类"
                    @click="openRenameMinor(major, minor)"
                  >
                    <i class="fa-solid fa-pen"></i>
                  </button>
                  <button
                    type="button"
                    class="mb-icon-btn"
                    title="合并到同大类其它细类"
                    :disabled="major.minors.length <= 1"
                    @click="openMerge(major, minor)"
                  >
                    <i class="fa-solid fa-code-merge"></i>
                  </button>
                  <button
                    type="button"
                    class="mb-icon-btn is-danger"
                    title="删除未被题目引用的细类"
                    :disabled="minor.question_count > 0"
                    @click="openDeleteMinor(major, minor)"
                  >
                    <i class="fa-solid fa-trash-can"></i>
                  </button>
                </div>
              </div>
              <div v-if="visibleMinors(major).length === 0" class="mb-muted">（无匹配的细类）</div>
            </div>
          </div>
        </div>
      </div>
    </template>

    <rizui_dialog
      :show="minorDialog.open"
      :title="minorDialog.mode === 'create' ? '新增细类' : '重命名细类'"
      icon="fa-solid fa-tag"
      width="520px"
      @update:show="onMinorDialogShow"
    >
      <div class="dialog-form">
        <div class="mb-muted">所属大类：{{ minorDialog.majorName }}（大类锁定，只读；仅可扩展细类）</div>
        <div class="mb-field">
          <label class="mb-field-label">细类名称 <span class="req">*</span></label>
          <rizui_text
            v-model="minorDialog.name"
            :placeholder="minorDialog.mode === 'create' ? '输入新细类名称（避免与已有细类同义）' : '输入新的细类名称'"
          />
          <span class="mb-field-hint">同大类下细类名唯一；重名时请改用「合并」。新增的 created_by = user。</span>
        </div>
        <div v-if="minorDialog.error" class="dialog-error">{{ minorDialog.error }}</div>
      </div>
      <template #footer>
        <rizui_button text="取消" :disabled="minorDialog.busy" @click="closeMinorDialog" />
        <rizui_button
          :text="minorDialog.mode === 'create' ? '新增细类' : '保存名称'"
          l-icon="fa-solid fa-check"
          primary
          :disabled="minorDialog.busy"
          @click="submitMinorDialog"
        />
      </template>
    </rizui_dialog>

    <rizui_dialog
      :show="mergeDialog.open"
      title="合并细类（去重）"
      icon="fa-solid fa-code-merge"
      width="560px"
      @update:show="onMergeDialogShow"
    >
      <div class="dialog-form">
        <div class="mb-muted">所属大类：{{ mergeDialog.majorName }}</div>
        <div class="dialog-message">
          将把源细类「<strong>{{ mergeDialog.sourceName }}</strong>」下的所有题目标签迁移到目标细类（已同时挂了目标细类的题目会自动去重），然后删除源细类。此操作可在同一大类内去重同义细类。
        </div>
        <div class="mb-field">
          <label class="mb-field-label">合并到目标细类 <span class="req">*</span></label>
          <select class="mb-select" :value="mergeDialog.targetId" aria-label="目标细类" @change="onMergeTargetChange">
            <option v-for="option in mergeDialog.targetOptions" :key="option.value" :value="option.value">
              {{ option.label }}
            </option>
          </select>
        </div>
        <div v-if="mergeDialog.error" class="dialog-error">{{ mergeDialog.error }}</div>
      </div>
      <template #footer>
        <rizui_button text="取消" :disabled="mergeDialog.busy" @click="closeMergeDialog" />
        <rizui_button
          text="确认合并"
          l-icon="fa-solid fa-code-merge"
          primary
          :disabled="mergeDialog.busy"
          @click="submitMerge"
        />
      </template>
    </rizui_dialog>

    <rizui_dialog
      :show="deleteDialog.open"
      title="删除未使用的细类"
      icon="fa-solid fa-trash-can"
      width="480px"
      @update:show="onDeleteDialogShow"
    >
      <div class="dialog-form">
        <div class="dialog-message">
          确定删除「{{ deleteDialog.majorName }} / {{ deleteDialog.minorName }}」吗？该细类未被任何题目引用。若想保留其题目关联，请改为先合并再用合并流程。
        </div>
        <div v-if="deleteDialog.error" class="dialog-error">{{ deleteDialog.error }}</div>
      </div>
      <template #footer>
        <rizui_button text="取消" :disabled="deleteDialog.busy" @click="closeDeleteDialog" />
        <rizui_button
          text="确认删除"
          l-icon="fa-solid fa-trash-can"
          danger
          :disabled="deleteDialog.busy"
          @click="submitDeleteMinor"
        />
      </template>
    </rizui_dialog>
  </div>
</template>
