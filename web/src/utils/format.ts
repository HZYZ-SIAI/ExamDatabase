const pad = (value: number): string => String(value).padStart(2, '0');

export function formatDateTime(iso?: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(
    date.getMinutes(),
  )}`;
}

export function formatDate(iso?: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  const unit = units[unitIndex] ?? 'B';
  return `${unitIndex === 0 ? Math.round(value) : value.toFixed(value >= 100 ? 0 : 1)} ${unit}`;
}

export function formatMastery(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return String(Math.round(value * 100) / 100);
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

export const HELP_ACTION_LABELS: Record<string, string> = {
  no_idea: '没思路',
  stuck: '卡住了',
  submit: '提交',
};

export const HELP_STATUS_LABELS: Record<string, string> = {
  pending: '等待 AI 接单',
  processing: '正在批改',
  answered: '已回复',
  expired: '已过期',
  cancelled: '已取消',
};

export function helpActionLabel(action: string): string {
  return HELP_ACTION_LABELS[action] ?? action;
}

export function helpStatusLabel(status: string): string {
  return HELP_STATUS_LABELS[status] ?? status;
}

export const CREATED_BY_LABELS: Record<string, string> = {
  seed: '种子数据',
  user: '用户新增',
  ai_approved: 'AI 申请 · 用户批准',
};

export function createdByLabel(createdBy: string): string {
  return CREATED_BY_LABELS[createdBy] ?? createdBy;
}

export function previewText(text: string, maxLength = 80): string {
  const collapsed = text.replace(/\s+/g, ' ').trim();
  if (collapsed === '') return '';
  return collapsed.length > maxLength ? `${collapsed.slice(0, maxLength)}…` : collapsed;
}
