<script setup lang="ts">
import { computed } from 'vue';
import ImageGallery from './ImageGallery.vue';
import MathMarkdown from './MathMarkdown.vue';
import SafeSvg from './SafeSvg.vue';
import type { QuestionImageRef } from '@/api/types';

const props = defineProps<{
  md?: string | null;
  svg?: string | null;
  images?: QuestionImageRef[];
}>();

const hasMarkdown = computed(() => Boolean((props.md ?? '').trim()));
const hasSvg = computed(() => Boolean((props.svg ?? '').trim()));
const hasImages = computed(() => Boolean(props.images && props.images.length > 0));
const hasAny = computed(() => hasMarkdown.value || hasSvg.value || hasImages.value);
</script>

<template>
  <div v-if="hasAny" class="mb-question-content">
    <MathMarkdown v-if="hasMarkdown" :source="md" />
    <SafeSvg v-if="hasSvg" :svg="svg" />
    <ImageGallery v-if="hasImages" :images="images" />
  </div>
</template>
