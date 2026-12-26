<script setup lang="ts">
import { ref } from 'vue';
import { api, assetUrl } from '@/api/client';
import type { QuestionImageRef } from '@/api/types';
import { errorMessage } from '@/utils/format';
import { compressImageToWebp } from '@/utils/image';

const props = defineProps<{
  modelValue: QuestionImageRef[];
  kind: 'question_image' | 'answer_image';
  hint?: string;
}>();

const emit = defineEmits<{
  'update:modelValue': [value: QuestionImageRef[]];
}>();

const uploading = ref(false);
const errorText = ref('');
const fileInput = ref<HTMLInputElement | null>(null);

function triggerSelect(): void {
  if (uploading.value) return;
  fileInput.value?.click();
}

async function onFiles(event: Event): Promise<void> {
  const target = event.target as HTMLInputElement;
  const files = Array.from(target.files ?? []);
  target.value = '';
  if (files.length === 0) return;

  errorText.value = '';
  uploading.value = true;
  const next = [...props.modelValue];
  try {
    for (const file of files) {
      const compressed = await compressImageToWebp(file);
      const baseName = file.name.replace(/\.[^.]+$/, '') || 'image';
      const extension = compressed.mimeType === 'image/webp' ? 'webp' : 'png';
      const asset = await api.uploadAsset({
        kind: props.kind,
        mime_type: compressed.mimeType,
        data_base64: compressed.dataUrl,
        filename: `${baseName}.${extension}`,
      });
      next.push({
        asset_id: asset.id,
        alt: baseName,
        width: compressed.width,
        height: compressed.height,
      });
      emit('update:modelValue', [...next]);
    }
  } catch (error) {
    errorText.value = errorMessage(error);
  } finally {
    uploading.value = false;
  }
}

function removeAt(index: number): void {
  emit(
    'update:modelValue',
    props.modelValue.filter((_, itemIndex) => itemIndex !== index),
  );
}
</script>

<template>
  <div>
    <div class="image-uploader-grid">
      <div v-for="(image, index) in props.modelValue" :key="image.asset_id" class="image-thumb">
        <a :href="assetUrl(image.asset_id)" target="_blank" rel="noopener noreferrer">
          <img :src="assetUrl(image.asset_id)" :alt="image.alt || '题图'" loading="lazy" />
        </a>
        <button type="button" class="image-thumb-remove" title="移除图片" @click="removeAt(index)">
          <i class="fa-solid fa-xmark"></i>
        </button>
      </div>
      <button type="button" class="image-upload-add" :disabled="uploading" @click="triggerSelect">
        <i class="fa-solid" :class="uploading ? 'fa-spinner fa-spin' : 'fa-image'"></i>
        <span>{{ uploading ? '压缩上传中…' : '添加图片' }}</span>
      </button>
    </div>
    <input
      ref="fileInput"
      type="file"
      accept="image/*"
      multiple
      style="display: none"
      @change="onFiles"
    />
    <p v-if="props.hint" class="mb-field-hint" style="margin: 6px 0 0">{{ props.hint }}</p>
    <p v-if="errorText" class="dialog-error" style="margin: 6px 0 0">{{ errorText }}</p>
  </div>
</template>
