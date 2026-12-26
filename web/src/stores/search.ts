import { reactive } from 'vue';
import type { ErrorType, Subject } from '@shared/constants';
import type { QuestionFilters, QuestionOrderField, SearchFormState } from '@/api/types';

export function defaultSearchFilters(): SearchFormState {
  return {
    q: '',
    subject: '',
    question_type: '',
    error_type: '',
    major_ids: [],
    minor_ids: [],
    masteryOp: 'any',
    masteryValue: null,
    masteryValue2: null,
    has_image: '',
    has_svg: '',
    created_from: '',
    created_to: '',
    order_by: '',
    order: 'desc',
  };
}

export const searchStore = reactive({
  filters: defaultSearchFilters(),
  page: 1,
  pageSize: 20,
  revision: 0,
});

export function resetSearchFilters(): void {
  Object.assign(searchStore.filters, defaultSearchFilters());
  searchStore.page = 1;
}

export function buildFilterParams(): QuestionFilters {
  const f = searchStore.filters;
  const params: QuestionFilters = {
    limit: searchStore.pageSize,
    offset: (searchStore.page - 1) * searchStore.pageSize,
    order: f.order,
  };

  const q = f.q.trim();
  if (q) params.q = q;
  if (f.subject) params.subject = f.subject;
  if (f.question_type) params.question_type = f.question_type;
  if (f.error_type) params.error_type = f.error_type;
  if (f.major_ids.length > 0) params.major_ids = [...f.major_ids];
  if (f.minor_ids.length > 0) params.minor_ids = [...f.minor_ids];

  const value = f.masteryValue;
  const value2 = f.masteryValue2;
  if (value !== null && Number.isFinite(value)) {
    switch (f.masteryOp) {
      case 'eq':
        params.mastery_min = value;
        params.mastery_max = value;
        break;
      case 'lt':
        params.mastery_lt = value;
        break;
      case 'lte':
        params.mastery_max = value;
        break;
      case 'gt':
        params.mastery_gt = value;
        break;
      case 'gte':
        params.mastery_min = value;
        break;
      case 'range':
        params.mastery_min = value;
        if (value2 !== null && Number.isFinite(value2)) params.mastery_max = value2;
        break;
      default:
        break;
    }
  }

  if (f.has_image === 'yes') params.has_image = true;
  else if (f.has_image === 'no') params.has_image = false;
  if (f.has_svg === 'yes') params.has_svg = true;
  else if (f.has_svg === 'no') params.has_svg = false;

  if (f.created_from) params.created_from = f.created_from;
  if (f.created_to) params.created_to = f.created_to;
  if (f.order_by) params.order_by = f.order_by;
  return params;
}

function numericArray(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => Number(item)).filter((item) => Number.isInteger(item) && item > 0);
}

function stringValue(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function numberValue(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function dateValue(value: unknown): string {
  if (typeof value !== 'string') return '';
  const matched = value.match(/^\d{4}-\d{2}-\d{2}/);
  return matched ? matched[0] : '';
}

/**
 * 处理 SSE ui:apply-filters 指令：把后端规范化的筛选条件回填到搜索页表单。
 * 掌握度由 mastery_min/max/lt/gt 还原为操作符 + 数值。
 */
export function applyUiFilters(raw: Record<string, unknown>): void {
  const f = defaultSearchFilters();
  f.q = stringValue(raw.q);
  if (typeof raw.subject === 'string') f.subject = raw.subject as Subject;
  f.question_type = stringValue(raw.question_type);
  if (typeof raw.error_type === 'string') f.error_type = raw.error_type as ErrorType;
  f.major_ids = numericArray(raw.major_ids);
  f.minor_ids = numericArray(raw.minor_ids);

  const min = numberValue(raw.mastery_min);
  const max = numberValue(raw.mastery_max);
  const lt = numberValue(raw.mastery_lt);
  const gt = numberValue(raw.mastery_gt);
  if (lt !== null) {
    f.masteryOp = 'lt';
    f.masteryValue = lt;
  } else if (gt !== null) {
    f.masteryOp = 'gt';
    f.masteryValue = gt;
  } else if (min !== null && max !== null) {
    if (min === max) {
      f.masteryOp = 'eq';
      f.masteryValue = min;
    } else {
      f.masteryOp = 'range';
      f.masteryValue = min;
      f.masteryValue2 = max;
    }
  } else if (min !== null) {
    f.masteryOp = 'gte';
    f.masteryValue = min;
  } else if (max !== null) {
    f.masteryOp = 'lte';
    f.masteryValue = max;
  }

  if (raw.has_image === true) f.has_image = 'yes';
  else if (raw.has_image === false) f.has_image = 'no';
  if (raw.has_svg === true) f.has_svg = 'yes';
  else if (raw.has_svg === false) f.has_svg = 'no';

  f.created_from = dateValue(raw.created_from);
  f.created_to = dateValue(raw.created_to);
  if (typeof raw.order_by === 'string' && raw.order_by) f.order_by = raw.order_by as QuestionOrderField;
  if (raw.order === 'asc' || raw.order === 'desc') f.order = raw.order;

  Object.assign(searchStore.filters, f);

  const limit = numberValue(raw.limit);
  const offset = numberValue(raw.offset);
  if (limit !== null && limit >= 1) {
    searchStore.pageSize = Math.min(Math.round(limit), 200);
    searchStore.page = offset !== null ? Math.floor(offset / limit) + 1 : 1;
  } else {
    searchStore.pageSize = 20;
    searchStore.page = 1;
  }
  searchStore.revision += 1;
}
