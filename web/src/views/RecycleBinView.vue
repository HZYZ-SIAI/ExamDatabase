<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { rizui_button, rizui_dialog, rizui_infobox } from 'riz-ui';
import { api } from '@/api/client';
import type { QuestionSummary } from '@/api/types';
import QuestionCard from '@/components/QuestionCard.vue';
import { liveState } from '@/stores/events';
import { toast } from '@/stores/toasts';
import { errorMessage, formatBytes } from '@/utils/format';

const router = useRouter();
const pageSize = 20;

const items = ref<QuestionSummary[]>([]);
const total = ref(0);
const page = ref(1);
const loading = ref(false);
const loadError = ref('');

const purgeTarget = ref<QuestionSummary | null>(null);
const purgeBusy = ref(false);
const emptyDialogOpen = ref(false);
const emptyBusy = ref(false);

const totalPages = computed(() => Math.max(1, Math.ceil(total.value / pageSize)));

async function load(): Promise<void> {
  loading.value = true;
  loadError.value = '';
  try {
    const result = await api.searchQuestions({
      deleted: true,
      limit: pageSize,
      offset: (page.value - 1) * pageSize,
      order_by: 'updated_at',
      order: 'desc',
    });
    items.value = result.items;
    total.value = result.total;
    const maxPage = Math.max(1, Math.ceil(result.total / pageSize));
    if (page.value > maxPage) page.value = maxPage;
  } catch (error) {
    loadError.value = errorMessage(error);
    items.value = [];
    total.value = 0;
  } finally {
    loading.value = false;
  }
}

watch([page, () => liveState.dataRevision], () => {
  void load();
});

onMounted(() => {
  void load();
});

function goPage(target: number): void {
  page.value = Math.min(Math.max(1, target), totalPages.value);
}

function viewQuestion(id: string): void {
  void router.push(`/questions/${encodeURIComponent(id)}`);
}

async function restoreQuestion(id: string): Promise<void> {
  try {
    await api.restoreQuestion(id);
    toast.success('已从回收站恢复', '题目已回到「搜索与管理」中');
    if (items.value.length === 1 && page.value > 1) page.value -= 1;
    else await load();
  } catch (error) {
    toast.error('恢复失败', errorMessage(error));
  }
}

function askPurge(question: QuestionSummary): void {
  purgeTarget.value = question;
}

function onPurgeDialogShow(value: boolean): void {
  if (!value && !purgeBusy.value) purgeTarget.value = null;
}

async function confirmPurge(): Promise<void> {
  const target = purgeTarget.value;
  if (!target) return;
  purgeBusy.value = true;
  try {
    const result = await api.purgeQuestion(target.id);
    toast.success(
      '已彻底删除',
      `删除 ${result.purged_questions} 题，清理 ${result.deleted_assets} 个孤立资源，释放 ${formatBytes(result.freed_bytes)}`,
    );
    purgeTarget.value = null;
    if (items.value.length === 1 && page.value > 1) page.value -= 1;
    else await load();
  } catch (error) {
    toast.error('彻底删除失败', errorMessage(error));
  } finally {
    purgeBusy.value = false;
  }
}

function onEmptyDialogShow(value: boolean): void {
  if (!value && !emptyBusy.value) emptyDialogOpen.value = false;
}

async function confirmEmpty(): Promise<void> {
  emptyBusy.value = true;
  try {
    const result = await api.emptyRecycleBin();
    toast.success(
      '回收站已清空',
      `永久删除 ${result.purged_questions} 题，清理 ${result.deleted_assets} 个孤立资源，释放 ${formatBytes(result.freed_bytes)}`,
    );
    emptyDialogOpen.value = false;
    page.value = 1;
    await load();
  } catch (error) {
    toast.error('清空回收站失败', errorMessage(error));
  } finally {
    emptyBusy.value = false;
  }
}
</script>

<template>
  <div>
    <div class="page-head">
      <div>
        <h1><i class="fa-solid fa-trash-can"></i> 回收站</h1>
        <p>软删除的错题保留在这里，可随时恢复；彻底删除 / 清空回收站会触发孤立资源 GC 以释放空间。</p>
      </div>
      <div class="page-head-actions">
        <rizui_button text="刷新" l-icon="fa-solid fa-rotate" @click="load" />
        <rizui_button
          text="清空回收站"
          l-icon="fa-solid fa-broom"
          danger
          :disabled="total === 0 || loading"
          @click="emptyDialogOpen = true"
        />
      </div>
    </div>

    <rizui_infobox
      type="info"
      text="彻底删除会级联清理题目标签、attempt_logs 留档与 AI 求助记录，并自动清理不再被引用的 assets 资源；该操作不可恢复。"
    />
    <rizui_infobox v-if="loadError" type="error" :text="`加载回收站失败：${loadError}`" />

    <div class="results-meta">
      <div>
        <template v-if="loading"><i class="fa-solid fa-spinner fa-spin"></i> 正在加载…</template>
        <template v-else>回收站中共有 <strong style="color: var(--rz-text)">{{ total }}</strong> 道错题</template>
      </div>
      <span v-if="total > 0">第 {{ page }} / {{ totalPages }} 页</span>
    </div>

    <div v-if="!loading && !loadError && items.length === 0" class="mb-panel mb-empty">
      <i class="fa-solid fa-trash-can"></i>
      <strong>回收站是空的</strong>
      <span>在「搜索与管理」中删除的错题会出现在这里。</span>
      <div style="margin-top: 12px">
        <rizui_button text="返回搜索与管理" l-icon="fa-solid fa-magnifying-glass" @click="router.push('/')" />
      </div>
    </div>

    <QuestionCard
      v-for="question in items"
      :key="question.id"
      :question="question"
      mode="recycle"
      @view="viewQuestion"
      @restore="restoreQuestion"
      @purge="askPurge(question)"
    />

    <div v-if="total > pageSize" class="pagination">
      <rizui_button
        text="上一页"
        l-icon="fa-solid fa-chevron-left"
        :disabled="page <= 1"
        @click="goPage(page - 1)"
      />
      <span class="pagination-info">第 {{ page }} / {{ totalPages }} 页 · 共 {{ total }} 题</span>
      <rizui_button
        text="下一页"
        r-icon="fa-solid fa-chevron-right"
        :disabled="page >= totalPages"
        @click="goPage(page + 1)"
      />
    </div>

    <rizui_dialog
      :show="purgeTarget !== null"
      title="彻底删除错题"
      icon="fa-solid fa-triangle-exclamation"
      width="540px"
      @update:show="onPurgeDialogShow"
    >
      <div v-if="purgeTarget" class="dialog-message">
        确定永久删除这道错题吗？该操作<strong>不可恢复</strong>：
        <div style="margin-top: 8px" class="mb-row">
          <span class="mb-chip is-subject">{{ purgeTarget.subject }}</span>
          <span class="mb-chip is-type">{{ purgeTarget.question_type }}</span>
        </div>
        <p style="margin-top: 8px">
          将级联删除题目标签、AI 求助与做题留档，并清理不再被任何题目 / 留档引用的孤立资源。
        </p>
      </div>
      <template #footer>
        <rizui_button text="取消" :disabled="purgeBusy" @click="purgeTarget = null" />
        <rizui_button
          text="永久删除"
          l-icon="fa-solid fa-trash-can"
          danger
          :disabled="purgeBusy"
          @click="confirmPurge"
        />
      </template>
    </rizui_dialog>

    <rizui_dialog
      :show="emptyDialogOpen"
      title="清空回收站"
      icon="fa-solid fa-triangle-exclamation"
      width="540px"
      @update:show="onEmptyDialogShow"
    >
      <div class="dialog-message">
        确定永久删除回收站中的全部 <strong>{{ total }}</strong> 道错题吗？该操作<strong>不可恢复</strong>，随后会自动清理孤立资源。
      </div>
      <template #footer>
        <rizui_button text="取消" :disabled="emptyBusy" @click="emptyDialogOpen = false" />
        <rizui_button
          text="清空回收站"
          l-icon="fa-solid fa-broom"
          danger
          :disabled="emptyBusy"
          @click="confirmEmpty"
        />
      </template>
    </rizui_dialog>
  </div>
</template>
