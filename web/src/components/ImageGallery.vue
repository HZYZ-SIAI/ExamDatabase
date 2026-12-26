<script setup lang="ts">
import { assetUrl } from '@/api/client';
import type { QuestionImageRef } from '@/api/types';

defineProps<{
  images?: QuestionImageRef[];
}>();
</script>

<template>
  <div v-if="images && images.length > 0" class="mb-image-gallery">
    <figure v-for="(image, index) in images" :key="`${image.asset_id}-${index}`">
      <a :href="assetUrl(image.asset_id)" target="_blank" rel="noopener noreferrer">
        <img
          :src="assetUrl(image.asset_id)"
          :alt="image.alt || `图片 ${index + 1}`"
          loading="lazy"
          :width="image.width"
          :height="image.height"
        />
      </a>
      <figcaption v-if="image.alt">{{ image.alt }}</figcaption>
    </figure>
  </div>
</template>
