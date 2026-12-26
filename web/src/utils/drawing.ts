import { getStroke } from 'perfect-freehand';

export type StrokeTool = 'pen' | 'highlighter' | 'eraser';

/** 归一化坐标 [x, y, pressure]：x/y ∈ [0,1] 相对画布宽高，pressure ∈ [0.05,1] */
export type StrokePoint = [number, number, number];

export interface Stroke {
  id: string;
  tool: StrokeTool;
  color: string;
  size: number;
  points: StrokePoint[];
}

export interface StrokeDocument {
  version: 1;
  strokes: Stroke[];
}

export const DEFAULT_TOOL_SIZES: Record<StrokeTool, number> = {
  pen: 4,
  highlighter: 14,
  eraser: 20,
};

export const DEFAULT_ANNOTATION_COLOR = '#1f2937';
export const DEFAULT_HIGHLIGHTER_COLOR = '#facc15';

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function createStrokeId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `s-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function isStrokeTool(value: unknown): value is StrokeTool {
  return value === 'pen' || value === 'highlighter' || value === 'eraser';
}

/** 解析并校验 assets 中保存的矢量笔迹 JSON（版本 / 字段非法项会被丢弃） */
export function parseStrokeDoc(raw: unknown): Stroke[] {
  if (!raw || typeof raw !== 'object') return [];
  const doc = raw as { strokes?: unknown };
  if (!Array.isArray(doc.strokes)) return [];

  const strokes: Stroke[] = [];
  for (const item of doc.strokes) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    const tool = record.tool;
    if (typeof record.id !== 'string' || !isStrokeTool(tool)) continue;
    if (typeof record.color !== 'string' || typeof record.size !== 'number' || !Number.isFinite(record.size)) {
      continue;
    }
    if (!Array.isArray(record.points)) continue;

    const points: StrokePoint[] = [];
    for (const point of record.points) {
      if (!Array.isArray(point) || point.length < 2) continue;
      const nx = Number(point[0]);
      const ny = Number(point[1]);
      const pressureRaw = point.length >= 3 ? Number(point[2]) : 0.5;
      if (!Number.isFinite(nx) || !Number.isFinite(ny)) continue;
      points.push([
        clamp(nx, 0, 1),
        clamp(ny, 0, 1),
        clamp(Number.isFinite(pressureRaw) ? pressureRaw : 0.5, 0.05, 1),
      ]);
    }
    if (points.length === 0) continue;
    strokes.push({
      id: record.id,
      tool,
      color: record.color,
      size: clamp(record.size, 1, 80),
      points,
    });
  }
  return strokes;
}

export function serializeStrokeDoc(strokes: readonly Stroke[]): string {
  const document: StrokeDocument = { version: 1, strokes: [...strokes] };
  return JSON.stringify(document);
}

function traceOutline(ctx: CanvasRenderingContext2D, outline: ReadonlyArray<readonly [number, number]>): void {
  if (outline.length === 0) return;
  const first = outline[0]!;
  ctx.beginPath();
  ctx.moveTo(first[0], first[1]);
  for (let index = 0; index < outline.length - 1; index += 1) {
    const current = outline[index]!;
    const next = outline[index + 1]!;
    const midX = (current[0] + next[0]) / 2;
    const midY = (current[1] + next[1]) / 2;
    ctx.quadraticCurveTo(current[0], current[1], midX, midY);
  }
  ctx.closePath();
}

function drawStroke(
  ctx: CanvasRenderingContext2D,
  stroke: Stroke,
  width: number,
  height: number,
): void {
  if (stroke.points.length === 0) return;

  ctx.save();
  const isEraser = stroke.tool === 'eraser';
  ctx.globalCompositeOperation = isEraser ? 'destination-out' : 'source-over';
  ctx.globalAlpha = stroke.tool === 'highlighter' ? 0.36 : 1;
  ctx.fillStyle = isEraser ? '#000000' : stroke.color;

  if (stroke.points.length === 1) {
    const point = stroke.points[0]!;
    const radius = Math.max(stroke.size / 2, 0.8) * (0.7 + 0.5 * point[2]);
    ctx.beginPath();
    ctx.arc(point[0] * width, point[1] * height, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  const input = stroke.points.map(
    ([nx, ny, pressure]) => [nx * width, ny * height, pressure] as [number, number, number],
  );
  const outline = getStroke(input, {
    size: stroke.size,
    thinning: stroke.tool === 'pen' ? 0.62 : 0,
    smoothing: 0.55,
    streamline: stroke.tool === 'pen' ? 0.45 : 0.32,
    simulatePressure: false,
    last: true,
  });
  if (outline.length > 0) {
    traceOutline(ctx, outline);
    ctx.fill();
  }
  ctx.restore();
}

export function renderStrokesToContext(
  ctx: CanvasRenderingContext2D,
  strokes: readonly Stroke[],
  width: number,
  height: number,
): void {
  for (const stroke of strokes) {
    drawStroke(ctx, stroke, width, height);
  }
}

export function paintPaperBackground(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
): void {
  ctx.save();
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.lineWidth = 0.7;
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
  for (let y = 28; y < height; y += 28) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(239, 68, 68, 0.22)';
  ctx.beginPath();
  ctx.moveTo(36, 0);
  ctx.lineTo(36, height);
  ctx.stroke();
  ctx.restore();
}

/**
 * 把归一化矢量笔迹渲染到独立画布（用于 PNG 快照 / 批注合成图）。
 * width/height 为 CSS 逻辑尺寸，scale 为输出倍率（建议 2）。
 */
export function createStrokesCanvas(
  strokes: readonly Stroke[],
  width: number,
  height: number,
  scale = 2,
  background: 'none' | 'paper' = 'none',
): HTMLCanvasElement {
  const safeWidth = Math.max(1, width);
  const safeHeight = Math.max(1, height);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(safeWidth * scale));
  canvas.height = Math.max(1, Math.round(safeHeight * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  if (background === 'paper') paintPaperBackground(ctx, safeWidth, safeHeight);

  // 笔迹（含橡皮擦 destination-out）先画在独立透明图层上，再叠加到画布：
  // 这样橡皮擦只擦除笔迹，不会把纸张底色一起擦成透明。
  const layer = document.createElement('canvas');
  layer.width = canvas.width;
  layer.height = canvas.height;
  const layerCtx = layer.getContext('2d');
  if (layerCtx) {
    layerCtx.setTransform(scale, 0, 0, scale, 0, 0);
    renderStrokesToContext(layerCtx, strokes, safeWidth, safeHeight);
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(layer, 0, 0);
    ctx.restore();
  } else {
    renderStrokesToContext(ctx, strokes, safeWidth, safeHeight);
  }
  return canvas;
}

export function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('PNG 导出失败（canvas.toBlob 返回空）'));
    }, 'image/png');
  });
}
