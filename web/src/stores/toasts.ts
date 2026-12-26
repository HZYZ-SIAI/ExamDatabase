import { reactive } from 'vue';

export type ToastType = 'info' | 'success' | 'warn' | 'error';

export interface ToastItem {
  id: number;
  type: ToastType;
  title: string;
  hint?: string;
  countdown: number;
}

export const toasts = reactive<ToastItem[]>([]);
let nextId = 1;

export function pushToast(input: {
  type?: ToastType;
  title: string;
  hint?: string;
  countdown?: number;
}): number {
  const type = input.type ?? 'info';
  const countdown = input.countdown ?? (type === 'error' ? 8 : type === 'warn' ? 6 : 4);
  const id = nextId;
  nextId += 1;
  const item: ToastItem = { id, type, title: input.title, countdown };
  if (input.hint) item.hint = input.hint;
  toasts.push(item);
  if (toasts.length > 7) {
    toasts.splice(0, toasts.length - 7);
  }
  return id;
}

export function removeToast(id: number): void {
  const index = toasts.findIndex((item) => item.id === id);
  if (index !== -1) toasts.splice(index, 1);
}

export const toast = {
  info: (title: string, hint?: string): number => pushToast({ type: 'info', title, hint }),
  success: (title: string, hint?: string): number => pushToast({ type: 'success', title, hint }),
  warn: (title: string, hint?: string): number => pushToast({ type: 'warn', title, hint }),
  error: (title: string, hint?: string): number => pushToast({ type: 'error', title, hint }),
};
