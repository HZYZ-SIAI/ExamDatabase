<script setup lang="ts">
import { computed } from 'vue';
import DOMPurify from 'dompurify';

const props = defineProps<{
  svg?: string | null;
}>();

const sanitized = computed(() => {
  const raw = (props.svg ?? '').trim();
  if (!raw) return '';
  return DOMPurify.sanitize(raw, {
    USE_PROFILES: { svg: true, svgFilters: true },
    FORBID_TAGS: ['script', 'foreignObject', 'iframe', 'object', 'embed', 'animate', 'set'],
    FORBID_ATTR: [
      'onload',
      'onerror',
      'onclick',
      'onmouseover',
      'onmouseenter',
      'onmouseleave',
      'onfocus',
      'onblur',
    ],
  }) as string;
});
</script>

<template>
  <div v-if="sanitized" class="mb-svg" v-html="sanitized"></div>
</template>
