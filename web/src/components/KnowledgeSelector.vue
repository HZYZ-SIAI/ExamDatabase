<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { rizui_button, rizui_text } from 'riz-ui';
import type { Subject } from '@shared/constants';
import type { MajorCategoryView, MinorCategoryView } from '@/api/types';
import { findMinor, knowledgeStore, loadKnowledge } from '@/stores/knowledge';

const props = defineProps<{
  modelValue: number[];
  subject?: Subject | '';
}>();

const emit = defineEmits<{
  'update:modelValue': [value: number[]];
}>();

const open = ref(false);
const search = ref('');
const rootRef = ref<HTMLElement | null>(null);

function onDocMouseDown(event: MouseEvent): void {
  if (!open.value) return;
  const root = rootRef.value;
  if (root && event.target instanceof Node && !root.contains(event.target)) {
    open.value = false;
  }
}

onMounted(() => {
  void loadKnowledge();
  document.addEventListener('mousedown', onDocMouseDown, true);
});

onBeforeUnmount(() => {
  document.removeEventListener('mousedown', onDocMouseDown, true);
});

const selectedItems = computed<Array<{ major: MajorCategoryView; minor: MinorCategoryView }>>(() => {
  const items: Array<{ major: MajorCategoryView; minor: MinorCategoryView }> = [];
  for (const id of props.modelValue) {
    const found = findMinor(id);
    if (found) items.push(found);
  }
  return items;
});

const groups = computed<Array<{ subject: Subject; majors: MajorCategoryView[] }>>(() => {
  const keyword = search.value.trim().toLowerCase();
  const source = knowledgeStore.listing?.subjects ?? [];
  const result: Array<{ subject: Subject; majors: MajorCategoryView[] }> = [];
  for (const group of source) {
    if (props.subject && group.subject !== props.subject) continue;
    const majors = group.majors.filter((major) => {
      if (!keyword) return true;
      if (major.name.toLowerCase().includes(keyword)) return true;
      if (major.book_label.toLowerCase().includes(keyword)) return true;
      return major.minors.some((minor) => minor.name.toLowerCase().includes(keyword));
    });
    if (majors.length > 0) result.push({ subject: group.subject, majors });
  }
  return result;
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

function isSelected(id: number): boolean {
  return props.modelValue.includes(id);
}

function toggle(id: number): void {
  const next = new Set(props.modelValue);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  emit('update:modelValue', [...next]);
}

function remove(id: number): void {
  emit(
    'update:modelValue',
    props.modelValue.filter((item) => item !== id),
  );
}

function clearAll(): void {
  emit('update:modelValue', []);
}
</script>

<template>
  <div ref="rootRef" class="mb-field" style="position: relative">
    <label class="mb-field-label"><i class="fa-solid fa-tags"></i> 知识点标签（可多选）</label>

    <div v-if="selectedItems.length > 0" class="minor-picker-selected">
      <span v-for="item in selectedItems" :key="item.minor.id" class="mb-chip is-tag">
        {{ item.major.name }} / {{ item.minor.name }}
        <button type="button" class="selected-chip-x" title="移除该细类" @click="remove(item.minor.id)">×</button>
      </span>
    </div>

    <button type="button" class="knowledge-trigger" @click="open = !open">
      <span v-if="props.modelValue.length === 0">
        {{ props.subject ? `在「${props.subject}」中选择已有细类…` : '选择知识点细类（录题前先匹配已有细类）…' }}
      </span>
      <span v-else style="color: inherit">已选 {{ props.modelValue.length }} 个细类 · 点击调整</span>
      <i class="fa-solid fa-chevron-down" style="font-size: 10px; color: var(--rz-subtext)"></i>
    </button>

    <div v-if="open" class="knowledge-panel">
      <div class="knowledge-panel-head">
        <div class="mb-grow">
          <rizui_text v-model="search" placeholder="搜索大类 / 细类…" />
        </div>
        <rizui_button text="清空" l-icon="fa-solid fa-eraser" @click="clearAll" />
      </div>
      <div class="knowledge-panel-list">
        <div v-if="knowledgeStore.loading && !knowledgeStore.listing" class="mb-muted" style="padding: 8px">
          加载知识点体系…
        </div>
        <div v-else-if="knowledgeStore.error" class="mb-muted" style="padding: 8px">
          加载失败：{{ knowledgeStore.error }}
        </div>
        <template v-else>
          <div v-for="group in groups" :key="group.subject">
            <div class="knowledge-group-title">{{ group.subject }}</div>
            <div v-for="major in group.majors" :key="major.id" class="knowledge-major">
              <div class="knowledge-major-head">
                <span class="knowledge-major-name">{{ major.name }}</span>
                <span class="knowledge-lock" :title="`大类锁定（is_locked=1）${major.book_label ? ` · ${major.book_label}` : ''}`">
                  <i class="fa-solid fa-lock"></i> 大类
                </span>
              </div>
              <div class="knowledge-minors">
                <button
                  v-for="minor in visibleMinors(major)"
                  :key="minor.id"
                  type="button"
                  class="knowledge-minor-toggle"
                  :class="{ 'is-selected': isSelected(minor.id) }"
                  @click="toggle(minor.id)"
                >
                  {{ minor.name }}
                  <small v-if="minor.question_count > 0">{{ minor.question_count }}</small>
                </button>
              </div>
            </div>
          </div>
          <div v-if="groups.length === 0" class="mb-muted" style="padding: 8px">没有匹配的知识点</div>
        </template>
      </div>
    </div>
    <span class="mb-field-hint">只能挂载已存在的细类；确需新增请先到「知识点管理」页征得用户同意后创建。</span>
  </div>
</template>
