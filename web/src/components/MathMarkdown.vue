<script setup lang="ts">
import { computed } from 'vue';
import { renderMarkdownWithMath } from '@/utils/markdown';

const props = defineProps<{
  source?: string | null;
}>();

const html = computed(() => renderMarkdownWithMath(props.source ?? ''));
</script>

<template>
  <div v-if="html" class="mb-markdown" v-html="html"></div>
</template>
