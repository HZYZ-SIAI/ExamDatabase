<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  createStrokeId,
  renderStrokesToContext,
  type Stroke,
  type StrokePoint,
  type StrokeTool,
} from '@/utils/drawing';

const props = defineProps<{
  strokes: Stroke[];
  tool: StrokeTool;
  color: string;
  size: number;
  stylusOnly?: boolean;
  paper?: boolean;
}>();

const emit = defineEmits<{
  stroke: [stroke: Stroke];
}>();

const rootRef = ref<HTMLElement | null>(null);
const canvasRef = ref<HTMLCanvasElement | null>(null);

const cssSize = { width: 0, height: 0 };
const pixelRatio =
  typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 3) : 1;

let drawingPointerId: number | null = null;
let currentStroke: Stroke | null = null;
let resizeObserver: ResizeObserver | null = null;
let lastStylusTouchAt = -Infinity;

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

function clampZeroOne(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function clampPressure(value: number): number {
  return Math.min(1, Math.max(0.05, value));
}

/**
 * 触控笔识别：
 *   - Pointer Events：pointerType === 'pen'
 *   - iPadOS Safari 兼容：Touch.touchType === 'stylus'（记录最近触控笔触时间，并读取 pointer 上可能存在的
 *     touchType 字段）
 */
function isStylusPointer(event: PointerEvent): boolean {
  if (event.pointerType === 'pen') return true;
  const extended = event as PointerEvent & { touchType?: string };
  if (extended.touchType === 'stylus') return true;
  if (event.pointerType === 'touch' && nowMs() - lastStylusTouchAt < 150) return true;
  return false;
}

function onDocumentTouch(event: TouchEvent): void {
  for (const touch of Array.from(event.changedTouches)) {
    const extended = touch as Touch & { touchType?: string };
    if (extended.touchType === 'stylus') {
      lastStylusTouchAt = nowMs();
    }
  }
}

function getNormalizedPoint(event: PointerEvent): StrokePoint | null {
  const canvas = canvasRef.value;
  if (!canvas) return null;
  const rect = canvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  const nx = clampZeroOne((event.clientX - rect.left) / rect.width);
  const ny = clampZeroOne((event.clientY - rect.top) / rect.height);
  let pressure = typeof event.pressure === 'number' && event.pressure > 0 ? event.pressure : 0.5;
  if (event.pointerType === 'mouse') pressure = 0.55;
  return [nx, ny, clampPressure(pressure)];
}

function redraw(): void {
  const canvas = canvasRef.value;
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.restore();

  if (cssSize.width <= 0 || cssSize.height <= 0) return;
  ctx.save();
  ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  const strokesToDraw = currentStroke ? [...props.strokes, currentStroke] : props.strokes;
  renderStrokesToContext(ctx, strokesToDraw, cssSize.width, cssSize.height);
  ctx.restore();
}

function syncCanvasSize(): void {
  const root = rootRef.value;
  const canvas = canvasRef.value;
  if (!root || !canvas) return;
  const width = Math.floor(root.clientWidth);
  const height = Math.floor(root.clientHeight);
  if (width <= 0 || height <= 0) return;
  if (cssSize.width === width && cssSize.height === height && canvas.width > 0) return;
  cssSize.width = width;
  cssSize.height = height;
  canvas.width = Math.max(1, Math.round(width * pixelRatio));
  canvas.height = Math.max(1, Math.round(height * pixelRatio));
  redraw();
}

function onPointerDown(event: PointerEvent): void {
  if (event.pointerType === 'mouse' && event.button !== 0) return;
  if (props.stylusOnly && !isStylusPointer(event)) return;
  if (drawingPointerId !== null) return;
  const point = getNormalizedPoint(event);
  if (!point) return;

  event.preventDefault();
  drawingPointerId = event.pointerId;
  try {
    canvasRef.value?.setPointerCapture(event.pointerId);
  } catch {
    // 忽略不支持 setPointerCapture 的环境
  }
  currentStroke = {
    id: createStrokeId(),
    tool: props.tool,
    color: props.color,
    size: props.size,
    points: [point],
  };
  redraw();
}

function appendPoints(event: PointerEvent): void {
  if (!currentStroke) return;
  const samples: PointerEvent[] = [];
  try {
    const coalesced =
      typeof event.getCoalescedEvents === 'function' ? event.getCoalescedEvents() : [];
    if (coalesced.length > 0) samples.push(...coalesced);
  } catch {
    // 忽略
  }
  if (samples.length === 0) samples.push(event);

  for (const sample of samples) {
    const point = getNormalizedPoint(sample);
    if (!point) continue;
    const last = currentStroke.points[currentStroke.points.length - 1];
    if (last) {
      const dx = (point[0] - last[0]) * cssSize.width;
      const dy = (point[1] - last[1]) * cssSize.height;
      if (dx * dx + dy * dy < 0.5) continue;
    }
    currentStroke.points.push(point);
  }
}

function onPointerMove(event: PointerEvent): void {
  if (drawingPointerId !== event.pointerId || !currentStroke) return;
  event.preventDefault();
  appendPoints(event);
  redraw();
}

function onPointerUp(event: PointerEvent): void {
  if (drawingPointerId !== event.pointerId) return;
  event.preventDefault();
  appendPoints(event);
  const finished = currentStroke;
  currentStroke = null;
  drawingPointerId = null;
  try {
    canvasRef.value?.releasePointerCapture(event.pointerId);
  } catch {
    // 忽略
  }
  if (finished && finished.points.length > 0) {
    emit('stroke', finished);
  }
  redraw();
}

function onPointerCancel(event: PointerEvent): void {
  if (drawingPointerId !== event.pointerId) return;
  currentStroke = null;
  drawingPointerId = null;
  try {
    canvasRef.value?.releasePointerCapture(event.pointerId);
  } catch {
    // 忽略
  }
  redraw();
}

function onLostCapture(event: PointerEvent): void {
  if (drawingPointerId === event.pointerId) {
    currentStroke = null;
    drawingPointerId = null;
    redraw();
  }
}

watch(
  () => props.strokes,
  () => {
    redraw();
  },
  { deep: true },
);

onMounted(() => {
  syncCanvasSize();
  if (typeof ResizeObserver !== 'undefined' && rootRef.value) {
    resizeObserver = new ResizeObserver(() => syncCanvasSize());
    resizeObserver.observe(rootRef.value);
  }
  document.addEventListener('touchstart', onDocumentTouch, { capture: true, passive: true });
  document.addEventListener('touchmove', onDocumentTouch, { capture: true, passive: true });
});

onBeforeUnmount(() => {
  resizeObserver?.disconnect();
  resizeObserver = null;
  document.removeEventListener('touchstart', onDocumentTouch, true);
  document.removeEventListener('touchmove', onDocumentTouch, true);
});

defineExpose({
  redraw,
  getSize: () => ({ width: cssSize.width, height: cssSize.height }),
});
</script>

<template>
  <div ref="rootRef" class="drawing-surface" :class="{ 'is-paper': paper }">
    <canvas
      ref="canvasRef"
      aria-label="手写画布"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerCancel"
      @lostpointercapture="onLostCapture"
      @contextmenu.prevent
    ></canvas>
  </div>
</template>
