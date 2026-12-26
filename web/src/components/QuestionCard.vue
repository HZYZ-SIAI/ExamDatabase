<script setup lang="ts">
import { computed } from 'vue';
import { rizui_button, rizui_checkbox } from 'riz-ui';
import { assetUrl } from '@/api/client';
import type { QuestionSummary } from '@/api/types';
import MathMarkdown from './MathMarkdown.vue';
import SafeSvg from './SafeSvg.vue';
import { formatDateTime, formatMastery } from '@/utils/format';

const props = defineProps<{
  question: QuestionSummary;
  mode?: 'active' | 'recycle';
  selectable?: boolean;
  selected?: boolean;
}>();

const emit = defineEmits<{
  view: [id: string];
  edit: [id: string];
  delete: [id: string];
  restore: [id: string];
  purge: [id: string];
  toggleSelect: [id: string, selected: boolean];
}>();

const firstImage = computed(() => props.question.content_images[0] ?? null);
const imageCount = computed(() => props.question.content_images.length);
const previewNote = computed(() => props.question.error_note || props.question.source || '');
</script>

<template>
  <article class="q-card">
    <div class="q-card-head">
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
      <span v-if="question.attempt_count > 0" class="mb-chip is-plain">已练 {{ question.attempt_count }} 次</span>
      <span v-if="question.has_svg" class="mb-chip is-plain">SVG</span>
      <span v-if="question.has_image" class="mb-chip is-plain">含图</span>
      <span class="q-card-date">
        <template v-if="mode === 'recycle'">删除于 {{ formatDateTime(question.deleted_at) }}</template>
        <template v-else>创建于 {{ formatDateTime(question.created_at) }}</template>
      </span>
      <rizui_checkbox
        v-if="selectable"
        class="q-card-select"
        :model-value="selected"
        r-label="加入组卷篮"
        @update:model-value="emit('toggleSelect', question.id, $event)"
      />
    </div>

    <div class="q-card-content">
      <div class="q-card-preview">
        <MathMarkdown v-if="question.content_md.trim()" :source="question.content_md" />
        <SafeSvg v-else-if="question.content_svg && question.content_svg.trim()" :svg="question.content_svg" />
        <div v-else class="mb-muted">（图片题 / 无文字题干）</div>
      </div>
      <a
        v-if="firstImage"
        :href="assetUrl(firstImage.asset_id)"
        target="_blank"
        rel="noopener noreferrer"
        class="q-card-thumb-link"
      >
        <img
          class="q-card-thumb"
          :src="assetUrl(firstImage.asset_id)"
          :alt="firstImage.alt || '题图'"
          loading="lazy"
        />
        <span v-if="imageCount > 1" class="mb-chip is-plain" style="margin-top: 4px">
          共 {{ imageCount }} 张图
        </span>
      </a>
    </div>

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

    <div class="q-card-foot">
      <div class="q-card-note">{{ previewNote || (question.content_svg ? '含矢量图形' : '') }}</div>
      <div class="q-card-actions">
        <template v-if="mode === 'recycle'">
          <rizui_button
            text="恢复"
            l-icon="fa-solid fa-rotate-left"
            primary
            @click="emit('restore', question.id)"
          />
          <rizui_button
            text="彻底删除"
            l-icon="fa-solid fa-trash-can"
            danger
            @click="emit('purge', question.id)"
          />
        </template>
        <template v-else>
          <rizui_button text="浏览" l-icon="fa-solid fa-eye" primary @click="emit('view', question.id)" />
          <rizui_button text="编辑" l-icon="fa-solid fa-pen" @click="emit('edit', question.id)" />
          <rizui_button text="删除" l-icon="fa-solid fa-trash-can" danger @click="emit('delete', question.id)" />
        </template>
      </div>
    </div>
  </article>
</template>
