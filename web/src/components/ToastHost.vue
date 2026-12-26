<script setup lang="ts">
import { rizui_toast } from 'riz-ui';
import { removeToast, toasts } from '@/stores/toasts';
import type { ToastItem } from '@/stores/toasts';

function toastProps(item: ToastItem): { type: string; color?: string } {
  if (item.type === 'success') return { type: 'info', color: '#2da44e' };
  if (item.type === 'warn') return { type: 'warn' };
  if (item.type === 'error') return { type: 'error' };
  return { type: 'info' };
}

function onClose(item: ToastItem): void {
  removeToast(item.id);
}
</script>

<template>
  <rizui_toast
    v-for="item in toasts"
    :key="item.id"
    v-bind="toastProps(item)"
    :title="item.title"
    :hint="item.hint"
    :countdown="item.countdown"
    :show-bar="true"
    :closable="true"
    @close="onClose(item)"
  />
</template>
