import { AppError } from '../errors.ts';

export function nowIso(): string {
  return new Date().toISOString();
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function ensureRecord(value: unknown, label = '请求体'): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new AppError(400, 'INVALID_ARGUMENT', `${label}必须是 JSON 对象`);
  }
  return value;
}

export function hasOwn(obj: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

export function invalidArgument(message: string, details?: unknown): AppError {
  return new AppError(400, 'INVALID_ARGUMENT', message, details);
}

interface StringOptions {
  required?: boolean;
  allowEmpty?: boolean;
  maxLength?: number;
  trim?: boolean;
}

function checkString(value: unknown, field: string, options: StringOptions): string {
  if (typeof value !== 'string') {
    throw invalidArgument(`${field} 必须是字符串`);
  }
  const result = options.trim ? value.trim() : value;
  if (options.allowEmpty === false && result.trim() === '') {
    throw invalidArgument(`${field} 不能为空`);
  }
  if (options.maxLength !== undefined && result.length > options.maxLength) {
    throw invalidArgument(`${field} 长度不能超过 ${options.maxLength} 个字符`);
  }
  return result;
}

/** 读取可选 / 必填字符串（undefined 或 null 视为缺失） */
export function readString(
  obj: Record<string, unknown>,
  key: string,
  options: StringOptions = {},
): string | undefined {
  const value = obj[key];
  if (value === undefined || value === null) {
    if (options.required) throw invalidArgument(`缺少必填字段 ${key}`);
    return undefined;
  }
  return checkString(value, key, options);
}

/** 用于 PATCH：区分「未提供」(undefined) 与「显式置空」(null) */
export function readNullableString(
  obj: Record<string, unknown>,
  key: string,
  options: StringOptions = {},
): string | null | undefined {
  if (!hasOwn(obj, key) || obj[key] === undefined) {
    if (options.required) throw invalidArgument(`缺少必填字段 ${key}`);
    return undefined;
  }
  const value = obj[key];
  if (value === null) return null;
  return checkString(value, key, options);
}

export function readEnum<T extends string>(
  obj: Record<string, unknown>,
  key: string,
  allowed: readonly T[],
  options: { required?: boolean } = {},
): T | undefined {
  const value = obj[key];
  if (value === undefined || value === null) {
    if (options.required) throw invalidArgument(`缺少必填字段 ${key}`);
    return undefined;
  }
  if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value)) {
    throw invalidArgument(`${key} 必须是以下取值之一：${allowed.join(' / ')}`, { field: key });
  }
  return value as T;
}

export function readNumber(
  obj: Record<string, unknown>,
  key: string,
  options: { required?: boolean; integer?: boolean; min?: number; max?: number } = {},
): number | undefined {
  const value = obj[key];
  if (value === undefined || value === null) {
    if (options.required) throw invalidArgument(`缺少必填字段 ${key}`);
    return undefined;
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw invalidArgument(`${key} 必须是有限数字`);
  }
  if (options.integer && !Number.isInteger(value)) {
    throw invalidArgument(`${key} 必须是整数`);
  }
  if (options.min !== undefined && value < options.min) {
    throw invalidArgument(`${key} 不能小于 ${options.min}`);
  }
  if (options.max !== undefined && value > options.max) {
    throw invalidArgument(`${key} 不能大于 ${options.max}`);
  }
  return value;
}

export function readBoolean(
  obj: Record<string, unknown>,
  key: string,
  options: { required?: boolean } = {},
): boolean | undefined {
  const value = obj[key];
  if (value === undefined || value === null) {
    if (options.required) throw invalidArgument(`缺少必填字段 ${key}`);
    return undefined;
  }
  if (typeof value !== 'boolean') {
    throw invalidArgument(`${key} 必须是布尔值`);
  }
  return value;
}

export function readStringArray(
  obj: Record<string, unknown>,
  key: string,
  options: { required?: boolean; nonEmpty?: boolean; maxItems?: number } = {},
): string[] | undefined {
  const value = obj[key];
  if (value === undefined || value === null) {
    if (options.required) throw invalidArgument(`缺少必填字段 ${key}`);
    return undefined;
  }
  if (!Array.isArray(value)) {
    throw invalidArgument(`${key} 必须是字符串数组`);
  }
  const items: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') throw invalidArgument(`${key} 的每一项都必须是字符串`);
    items.push(item);
  }
  if (options.nonEmpty && items.length === 0) throw invalidArgument(`${key} 不能为空数组`);
  if (options.maxItems !== undefined && items.length > options.maxItems) {
    throw invalidArgument(`${key} 最多包含 ${options.maxItems} 项`);
  }
  return items;
}

export function readIntegerArray(
  obj: Record<string, unknown>,
  key: string,
  options: { required?: boolean; nonEmpty?: boolean; maxItems?: number } = {},
): number[] | undefined {
  const value = obj[key];
  if (value === undefined || value === null) {
    if (options.required) throw invalidArgument(`缺少必填字段 ${key}`);
    return undefined;
  }
  if (!Array.isArray(value)) {
    throw invalidArgument(`${key} 必须是整数数组`);
  }
  const items: number[] = [];
  for (const item of value) {
    if (typeof item !== 'number' || !Number.isInteger(item)) {
      throw invalidArgument(`${key} 的每一项都必须是整数`);
    }
    items.push(item);
  }
  if (options.nonEmpty && items.length === 0) throw invalidArgument(`${key} 不能为空数组`);
  if (options.maxItems !== undefined && items.length > options.maxItems) {
    throw invalidArgument(`${key} 最多包含 ${options.maxItems} 项`);
  }
  return items;
}

export function parseJsonArray<T>(text: unknown): T[] {
  if (typeof text !== 'string' || text.trim() === '') return [];
  try {
    const parsed: unknown = JSON.parse(text);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

/** 为 LIKE ... ESCAPE '\' 转义用户输入 */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/** 把 YYYY-MM-DD 或 ISO 时间统一为 UTC ISO 时间串（date-only 的 to 边界取当天结束） */
export function normalizeDateBound(value: string, edge: 'from' | 'to', field: string): string {
  const trimmed = value.trim();
  if (!trimmed) throw invalidArgument(`${field} 不能为空`);
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(trimmed);
  const candidate = dateOnly
    ? edge === 'from'
      ? `${trimmed}T00:00:00.000Z`
      : `${trimmed}T23:59:59.999Z`
    : trimmed;
  const timestamp = Date.parse(candidate);
  if (Number.isNaN(timestamp)) {
    throw invalidArgument(`${field} 不是合法的日期或时间：${value}`);
  }
  return new Date(timestamp).toISOString();
}

export function dedupe<T>(items: readonly T[]): T[] {
  return [...new Set(items)];
}

/** 解析路径参数 / 正整数 ID（兼容数字与纯数字字符串） */
export function parsePositiveInteger(value: unknown, field = 'id'): number {
  const numeric =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && /^\d+$/.test(value.trim())
        ? Number(value.trim())
        : Number.NaN;
  if (!Number.isInteger(numeric) || numeric < 1) {
    throw invalidArgument(`${field} 必须是正整数`);
  }
  return numeric;
}
