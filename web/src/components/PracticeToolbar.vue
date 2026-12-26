<script setup lang="ts">
import { rizui_button, rizui_switch } from 'riz-ui';
import type { StrokeTool } from '@/utils/drawing';

defineProps<{
  tool: StrokeTool;
  color: string;
  size: number;
  stylusOnly: boolean;
  canUndo: boolean;
  canRedo: boolean;
  hasStrokes: boolean;
  compact?: boolean;
}>();

const emit = defineEmits<{
  'update:tool': [tool: StrokeTool];
  'update:color': [color: string];
  'update:size': [size: number];
  'update:stylusOnly': [value: boolean];
  undo: [];
  redo: [];
  clear: [];
}>();

const PRESET_COLORS = ['#1f2937', '#e05555', '#2f6feb', '#14a37f', '#f59e0b', '#a855f7'];

const TOOLS: Array<{ id: StrokeTool; label: string; icon: string }> = [
  { id: 'pen', label: '钢笔', icon: 'fa-solid fa-pen-nib' },
  { id: 'highlighter', label: '荧光笔', icon: 'fa-solid fa-highlighter' },
  { id: 'eraser', label: '橡皮', icon: 'fa-solid fa-eraser' },
];

function selectTool(tool: StrokeTool): void {
  emit('update:tool', tool);
}

function onColorInput(event: Event): void {
  emit('update:color', (event.target as HTMLInputElement).value);
}

function onSizeInput(event: Event): void {
  const value = Number((event.target as HTMLInputElement).value);
  if (Number.isFinite(value)) emit('update:size', value);
}
</script>

<template>
  <div class="practice-toolbar" :class="{ 'is-compact': compact }">
    <div class="pt-group">
      <button
        v-for="item in TOOLS"
        :key="item.id"
        type="button"
        class="pt-tool"
        :class="{ 'is-active': tool === item.id }"
        :title="item.label"
        @click="selectTool(item.id)"
      >
        <i :class="item.icon"></i><span>{{ item.label }}</span>
      </button>
    </div>

    <div class="pt-group">
      <button
        v-for="preset in PRESET_COLORS"
        :key="preset"
        type="button"
        class="pt-color"
        :class="{ 'is-active': color.toLowerCase() === preset }"
        :style="{ background: preset }"
        :title="`颜色 ${preset}`"
        @click="emit('update:color', preset)"
      ></button>
      <label class="pt-color-custom" title="自定义颜色">
        <i class="fa-solid fa-eye-dropper"></i>
        <input type="color" :value="color" aria-label="自定义笔触颜色" @input="onColorInput" />
      </label>
    </div>

    <div class="pt-group pt-size">
      <i class="fa-solid fa-circle" :style="{ fontSize: '8px', color }"></i>
      <input
        type="range"
        min="1"
        max="30"
        step="1"
        :value="size"
        aria-label="笔触粗细"
        @input="onSizeInput"
      />
      <span class="pt-size-label">{{ size }}px</span>
    </div>

    <div class="pt-group">
      <rizui_button
        text="撤销"
        l-icon="fa-solid fa-rotate-left"
        :disabled="!canUndo"
        @click="emit('undo')"
      />
      <rizui_button
        text="重做"
        l-icon="fa-solid fa-rotate-right"
        :disabled="!canRedo"
        @click="emit('redo')"
      />
      <rizui_button
        text="清空"
        l-icon="fa-solid fa-broom"
        :disabled="!hasStrokes"
        @click="emit('clear')"
      />
    </div>

    <div
      class="pt-group pt-stylus"
      title="开启后仅响应触控笔（pointerType === pen；兼容 iPadOS Touch.touchType === stylus），避免手掌误触"
    >
      <rizui_switch
        :model-value="stylusOnly"
        @update:model-value="emit('update:stylusOnly', $event)"
      />
      <span>仅触控笔绘制</span>
    </div>
  </div>
</template>
