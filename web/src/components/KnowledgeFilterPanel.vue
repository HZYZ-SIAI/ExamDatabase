<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { rizui_button, rizui_checkbox, rizui_text } from 'riz-ui';
import type { Subject } from '@shared/constants';
import type { MajorCategoryView, MinorCategoryView } from '@/api/types';
import { knowledgeStore, loadKnowledge } from '@/stores/knowledge';

const props = defineProps<{
  majorIds: number[];
  minorIds: number[];
  subject?: Subject | '';
}>();

const emit = defineEmits<{
  'update:majorIds': [value: number[]];
  'update:minorIds': [value: number[]];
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

function isMajorSelected(id: number): boolean {
  return props.majorIds.includes(id);
}

function isMinorSelected(id: number): boolean {
  return props.minorIds.includes(id);
}

function toggleMajor(id: number, checked: boolean): void {
  const next = new Set(props.majorIds);
  if (checked) next.add(id);
  else next.delete(id);
  emit('update:majorIds', [...next]);
}

function toggleMinor(id: number): void {
  const next = new Set(props.minorIds);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  emit('update:minorIds', [...next]);
}

function clearAll(): void {
  emit('update:majorIds', []);
  emit('update:minorIds', []);
}
</script>

<template>
  <div ref="rootRef" class="mb-field" style="position: relative">
    <label class="mb-field-label"><i class="fa-solid fa-tags"></i> 知识点（大类 / 细类多选）</label>
    <button type="button" class="knowledge-trigger" @click="open = !open">
      <span v-if="props.majorIds.length === 0 && props.minorIds.length === 0">全部知识点</span>
      <span v-else style="color: inherit">
        已选 {{ props.majorIds.length }} 个大类 · {{ props.minorIds.length }} 个细类
      </span>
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
                <rizui_checkbox
                  :model-value="isMajorSelected(major.id)"
                  :r-label="major.name"
                  @update:model-value="toggleMajor(major.id, $event)"
                />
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
                  :class="{ 'is-selected': isMinorSelected(minor.id) }"
                  @click="toggleMinor(minor.id)"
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
  </div>
</template>
