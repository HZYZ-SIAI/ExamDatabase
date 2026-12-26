<script setup lang="ts">
import QuestionContent from '@/components/QuestionContent.vue';
import type { QuestionDetail } from '@/api/types';
import { formatMastery } from '@/utils/format';

defineProps<{
  questions: QuestionDetail[];
  title: string;
  includeKeyIdea: boolean;
  includeStandardAnswer: boolean;
  includeErrorInfo: boolean;
  includeTags: boolean;
  answerSpaceHeight: number;
  generatedAt: string;
}>();

function hasKeyIdea(question: QuestionDetail): boolean {
  return Boolean((question.key_idea_md ?? '').trim() || (question.key_idea_svg ?? '').trim());
}

function hasStandardAnswer(question: QuestionDetail): boolean {
  return Boolean(
    (question.standard_answer_md ?? '').trim() ||
      (question.standard_answer_svg ?? '').trim() ||
      question.answer_images.length > 0,
  );
}
</script>

<template>
  <article class="compose-paper">
    <header class="compose-paper-head">
      <h1>{{ title.trim() || '错题组卷' }}</h1>
      <div class="compose-paper-meta">
        MistakeBook 错题组卷 · 共 {{ questions.length }} 题 · 生成时间 {{ generatedAt }}
      </div>
    </header>

    <div v-if="questions.length === 0" class="compose-empty">
      组卷篮为空：请在「搜索与管理」中勾选「加入组卷篮」，或在「浏览错题」点击「加入组卷篮」，或等待 AI 通过
      MCP ui_trigger_export_view 送达题组。
    </div>

    <section v-for="(question, index) in questions" :key="question.id" class="print-question">
      <div class="print-question-head">
        <span class="print-q-num">{{ index + 1 }}.</span>
        <span class="print-q-meta">{{ question.subject }} · {{ question.question_type }}</span>
        <span class="print-q-mastery">掌握度 {{ formatMastery(question.mastery_score) }}</span>
      </div>

      <QuestionContent
        :md="question.content_md"
        :svg="question.content_svg"
        :images="question.content_images"
      />

      <div
        v-if="answerSpaceHeight > 0"
        class="print-answer-space"
        :style="{ height: `${answerSpaceHeight}mm` }"
      ></div>

      <template v-if="includeKeyIdea && hasKeyIdea(question)">
        <h3 class="print-section-title">关键思路</h3>
        <QuestionContent :md="question.key_idea_md" :svg="question.key_idea_svg" />
      </template>

      <template v-if="includeStandardAnswer && hasStandardAnswer(question)">
        <h3 class="print-section-title">标准答案</h3>
        <QuestionContent
          :md="question.standard_answer_md"
          :svg="question.standard_answer_svg"
          :images="question.answer_images"
        />
      </template>

      <div
        v-if="includeErrorInfo && (question.error_type || question.error_note || question.source)"
        class="print-info"
      >
        <strong>错因与来源：</strong>
        <span v-if="question.error_type">错因：{{ question.error_type }}；</span>
        <span v-if="question.error_note">{{ question.error_note }}；</span>
        <span v-if="question.source">来源：{{ question.source }}</span>
      </div>

      <div v-if="includeTags && question.tags.length > 0" class="print-tags">
        <strong>知识点：</strong>
        <span
          v-for="(tag, tagIndex) in question.tags"
          :key="`${tag.major_id}-${tag.minor_id}`"
          class="print-tag"
        >
          {{ tag.major_name }} / {{ tag.minor_name }}{{ tagIndex < question.tags.length - 1 ? '、' : '' }}
        </span>
      </div>
    </section>

    <footer class="compose-paper-foot">— 由 MistakeBook 生成 —</footer>
  </article>
</template>
