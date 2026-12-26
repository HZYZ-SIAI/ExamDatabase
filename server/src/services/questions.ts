import { randomUUID } from 'node:crypto';
import {
  ERROR_TYPES,
  QUESTION_TYPES,
  SUBJECTS,
  isValidQuestionType,
  type AssetKind,
  type ErrorType,
  type Subject,
} from '../../../shared/constants.ts';
import { badRequest, conflict, notFound } from '../errors.ts';
import { type Db, withTransaction } from '../db/sqlite.ts';
import { collectOrphanAssets, findAssetKindProblems } from './assets.ts';
import {
  dedupe,
  ensureRecord,
  escapeLike,
  hasOwn,
  invalidArgument,
  isRecord,
  normalizeDateBound,
  nowIso,
  parseJsonArray,
  parsePositiveInteger,
  readEnum,
  readIntegerArray,
  readNullableString,
  readNumber,
  readString,
} from '../util/validate.ts';

export interface QuestionImageRef {
  asset_id: string;
  alt?: string;
  width?: number;
  height?: number;
}

export interface DraftPageRef {
  page_index: number;
  json_asset_id: string | null;
  png_asset_id: string | null;
}

export interface QuestionTagView {
  major_id: number;
  major_name: string;
  book_label: string;
  subject: Subject;
  minor_id: number;
  minor_name: string;
}

export interface AttemptLogView {
  id: string;
  question_id: string;
  button_history: string[];
  annotation_json_asset_id: string | null;
  annotation_png_asset_id: string | null;
  draft_pages: DraftPageRef[];
  ai_reply_md: string | null;
  suggested_error_type: ErrorType | null;
  score_delta: number;
  applied_score_delta: number;
  created_at: string;
}

export interface QuestionSummary {
  id: string;
  subject: Subject;
  question_type: string;
  content_md: string;
  content_svg: string | null;
  content_images: QuestionImageRef[];
  error_type: ErrorType | null;
  error_note: string | null;
  source: string | null;
  mastery_score: number;
  attempt_count: number;
  last_practiced_at: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  has_image: boolean;
  has_svg: boolean;
  tags: QuestionTagView[];
}

export interface QuestionDetail extends QuestionSummary {
  key_idea_md: string | null;
  key_idea_svg: string | null;
  standard_answer_md: string | null;
  standard_answer_svg: string | null;
  answer_images: QuestionImageRef[];
  attempt_logs: AttemptLogView[];
}

export interface QuestionRow {
  id: string;
  subject: Subject;
  question_type: string;
  content_md: string;
  content_svg: string | null;
  content_images: string;
  error_type: ErrorType | null;
  error_note: string | null;
  key_idea_md: string | null;
  key_idea_svg: string | null;
  standard_answer_md: string | null;
  standard_answer_svg: string | null;
  answer_images: string;
  source: string | null;
  mastery_score: number | bigint;
  attempt_count: number | bigint;
  last_practiced_at: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export const QUESTION_ORDER_FIELDS = ['created_at', 'updated_at', 'mastery_score', 'last_practiced_at'] as const;
export type QuestionOrderField = (typeof QUESTION_ORDER_FIELDS)[number];

export interface QuestionSearchFilters {
  q?: string;
  subject?: Subject;
  question_type?: string;
  error_type?: ErrorType;
  major_ids?: number[];
  minor_ids?: number[];
  mastery_min?: number;
  mastery_max?: number;
  mastery_lt?: number;
  mastery_gt?: number;
  has_image?: boolean;
  has_svg?: boolean;
  created_from?: string;
  created_to?: string;
  order_by?: QuestionOrderField;
  order?: 'asc' | 'desc';
  limit: number;
  offset: number;
  deleted: boolean;
}

export interface QuestionSearchResult {
  items: QuestionSummary[];
  total: number;
  limit: number;
  offset: number;
}

export interface PurgeResult {
  purged_questions: number;
  deleted_assets: number;
  freed_bytes: number;
}

const MAX_TEXT_LENGTH = 200_000;
const MAX_SVG_LENGTH = 1_000_000;
const MAX_SHORT_TEXT_LENGTH = 5_000;

function requireQuestionId(raw: unknown): string {
  return readString({ id: raw }, 'id', { required: true, allowEmpty: false, maxLength: 100, trim: true })!;
}

function selectQuestionRow(db: Db, id: string): QuestionRow | undefined {
  return db.prepare('SELECT * FROM questions WHERE id = ?').get(id) as QuestionRow | undefined;
}

function parseImageRefsFromDb(text: unknown): QuestionImageRef[] {
  const items = parseJsonArray<unknown>(text);
  const refs: QuestionImageRef[] = [];
  for (const item of items) {
    if (!isRecord(item)) continue;
    const assetId = item.asset_id;
    if (typeof assetId !== 'string' || assetId.length === 0) continue;
    const ref: QuestionImageRef = { asset_id: assetId };
    if (typeof item.alt === 'string') ref.alt = item.alt;
    if (typeof item.width === 'number' && Number.isFinite(item.width)) ref.width = item.width;
    if (typeof item.height === 'number' && Number.isFinite(item.height)) ref.height = item.height;
    refs.push(ref);
  }
  return refs;
}

function normalizeImageRefsInput(raw: unknown, field: string): QuestionImageRef[] {
  if (!Array.isArray(raw)) throw invalidArgument(`${field} 必须是数组`);
  if (raw.length > 100) throw invalidArgument(`${field} 最多包含 100 项`);
  return raw.map((item, index) => {
    if (!isRecord(item)) throw invalidArgument(`${field}[${index}] 必须是对象`);
    const assetId = readString(item, 'asset_id', { required: true, allowEmpty: false, maxLength: 100, trim: true })!;
    const ref: QuestionImageRef = { asset_id: assetId };
    if (item.alt !== undefined && item.alt !== null) {
      if (typeof item.alt !== 'string') throw invalidArgument(`${field}[${index}].alt 必须是字符串`);
      if (item.alt.length > 500) throw invalidArgument(`${field}[${index}].alt 过长`);
      ref.alt = item.alt;
    }
    for (const dim of ['width', 'height'] as const) {
      const value = item[dim];
      if (value !== undefined && value !== null) {
        if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
          throw invalidArgument(`${field}[${index}].${dim} 必须是正数`);
        }
        ref[dim] = value;
      }
    }
    return ref;
  });
}

function validateImageAssetRefs(
  db: Db,
  refs: readonly QuestionImageRef[],
  expectedKind: AssetKind,
  field: string,
): void {
  if (refs.length === 0) return;
  const problems = findAssetKindProblems(
    db,
    refs.map((ref) => ({ id: ref.asset_id, expectedKind })),
  );
  if (problems.length > 0) {
    throw badRequest(`${field} 引用的图片资源不存在或类型不符`, 'INVALID_ASSET_REFERENCE', {
      field,
      expected_kind: expectedKind,
      problems,
    });
  }
}

function validateMinorIds(db: Db, minorIds: readonly number[]): number[] {
  const unique = dedupe(minorIds);
  if (unique.length === 0) return unique;
  const placeholders = unique.map(() => '?').join(',');
  const rows = db
    .prepare(`SELECT id FROM minor_categories WHERE id IN (${placeholders})`)
    .all(...unique) as Array<{ id: number | bigint }>;
  const found = new Set(rows.map((row) => Number(row.id)));
  const missing = unique.filter((id) => !found.has(id));
  if (missing.length > 0) {
    throw badRequest('minor_ids 包含不存在的细类 ID', 'INVALID_MINOR_IDS', { missing });
  }
  return unique;
}

function pickString(value: unknown, field: string, maxLength: number): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw invalidArgument(`${field} 必须是字符串`);
  const trimmed = value.trim();
  if (trimmed === '') return undefined;
  if (trimmed.length > maxLength) throw invalidArgument(`${field} 长度不能超过 ${maxLength}`);
  return trimmed;
}

function parseNumberLike(value: unknown, field: string): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'string' && value.trim() === '') return undefined;
  const numeric = typeof value === 'number' ? value : typeof value === 'string' ? Number(value.trim()) : Number.NaN;
  if (!Number.isFinite(numeric)) throw invalidArgument(`${field} 必须是有限数字`);
  return numeric;
}

function parseBoolLike(value: unknown, field: string): boolean | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (['true', '1', 'yes', 'on'].includes(normalized)) return true;
    if (['false', '0', 'no', 'off'].includes(normalized)) return false;
  }
  throw invalidArgument(`${field} 必须是布尔值`);
}

function parseIdLikeList(value: unknown, field: string): number[] | undefined {
  if (value === undefined || value === null) return undefined;
  let items: unknown[];
  if (Array.isArray(value)) {
    items = value;
  } else if (typeof value === 'string') {
    if (value.trim() === '') return undefined;
    items = value
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean);
  } else {
    throw invalidArgument(`${field} 必须是数组或以逗号分隔的 ID 列表`);
  }
  if (items.length > 200) throw invalidArgument(`${field} 最多包含 200 项`);
  const ids = items.map((item) => parsePositiveInteger(item, field));
  return dedupe(ids);
}

/** 把 REST 查询串 / MCP 参数统一规范化为搜索过滤条件（无效输入抛出 400） */
export function normalizeQuestionFilters(rawInput: unknown): QuestionSearchFilters {
  const input =
    rawInput === undefined || rawInput === null ? {} : ensureRecord(rawInput, '筛选条件');

  const filters: QuestionSearchFilters = { limit: 20, offset: 0, deleted: false };

  const q = pickString(input.q, 'q', 300);
  if (q !== undefined) filters.q = q;

  const subjectRaw = pickString(input.subject, 'subject', 20);
  let subject: Subject | undefined;
  if (subjectRaw !== undefined) {
    if (!(SUBJECTS as readonly string[]).includes(subjectRaw)) {
      throw invalidArgument(`subject 必须是以下取值之一：${SUBJECTS.join(' / ')}`);
    }
    subject = subjectRaw as Subject;
    filters.subject = subject;
  }

  const questionType = pickString(input.question_type, 'question_type', 64);
  if (questionType !== undefined) {
    const valid = subject
      ? isValidQuestionType(subject, questionType)
      : SUBJECTS.some((item) => isValidQuestionType(item, questionType));
    if (!valid) {
      throw invalidArgument(
        subject ? `题型「${questionType}」不属于科目「${subject}」` : `未知题型：${questionType}`,
      );
    }
    filters.question_type = questionType;
  }

  const errorTypeRaw = pickString(input.error_type, 'error_type', 64);
  if (errorTypeRaw !== undefined) {
    if (!(ERROR_TYPES as readonly string[]).includes(errorTypeRaw)) {
      throw invalidArgument(`error_type 必须是以下取值之一：${ERROR_TYPES.join(' / ')}`);
    }
    filters.error_type = errorTypeRaw as ErrorType;
  }

  const majorIds = parseIdLikeList(input.major_ids, 'major_ids');
  if (majorIds !== undefined) filters.major_ids = majorIds;
  const minorIds = parseIdLikeList(input.minor_ids, 'minor_ids');
  if (minorIds !== undefined) filters.minor_ids = minorIds;

  const masteryMin = parseNumberLike(input.mastery_min, 'mastery_min');
  if (masteryMin !== undefined) filters.mastery_min = masteryMin;
  const masteryMax = parseNumberLike(input.mastery_max, 'mastery_max');
  if (masteryMax !== undefined) filters.mastery_max = masteryMax;
  const masteryLt = parseNumberLike(input.mastery_lt, 'mastery_lt');
  if (masteryLt !== undefined) filters.mastery_lt = masteryLt;
  const masteryGt = parseNumberLike(input.mastery_gt, 'mastery_gt');
  if (masteryGt !== undefined) filters.mastery_gt = masteryGt;

  const hasImage = parseBoolLike(input.has_image, 'has_image');
  if (hasImage !== undefined) filters.has_image = hasImage;
  const hasSvg = parseBoolLike(input.has_svg, 'has_svg');
  if (hasSvg !== undefined) filters.has_svg = hasSvg;

  const createdFromRaw = pickString(input.created_from, 'created_from', 40);
  if (createdFromRaw !== undefined) {
    filters.created_from = normalizeDateBound(createdFromRaw, 'from', 'created_from');
  }
  const createdToRaw = pickString(input.created_to, 'created_to', 40);
  if (createdToRaw !== undefined) {
    filters.created_to = normalizeDateBound(createdToRaw, 'to', 'created_to');
  }

  const orderByRaw = pickString(input.order_by, 'order_by', 40);
  if (orderByRaw !== undefined) {
    if (!(QUESTION_ORDER_FIELDS as readonly string[]).includes(orderByRaw)) {
      throw invalidArgument(`order_by 必须是以下取值之一：${QUESTION_ORDER_FIELDS.join(' / ')}`);
    }
    filters.order_by = orderByRaw as QuestionOrderField;
  }
  const orderRaw = pickString(input.order, 'order', 10);
  if (orderRaw !== undefined) {
    const normalized = orderRaw.toLowerCase();
    if (normalized !== 'asc' && normalized !== 'desc') {
      throw invalidArgument('order 必须是 asc 或 desc');
    }
    filters.order = normalized;
  }

  const limitRaw = parseNumberLike(input.limit, 'limit');
  if (limitRaw !== undefined) {
    if (!Number.isInteger(limitRaw) || limitRaw < 1) throw invalidArgument('limit 必须是正整数');
    filters.limit = Math.min(limitRaw, 200);
  }
  const offsetRaw = parseNumberLike(input.offset, 'offset');
  if (offsetRaw !== undefined) {
    if (!Number.isInteger(offsetRaw) || offsetRaw < 0) throw invalidArgument('offset 必须是非负整数');
    filters.offset = offsetRaw;
  }
  const deleted = parseBoolLike(input.deleted, 'deleted');
  if (deleted !== undefined) filters.deleted = deleted;

  return filters;
}

function hydrateQuestionTags(db: Db, questionIds: readonly string[]): Map<string, QuestionTagView[]> {
  const result = new Map<string, QuestionTagView[]>();
  if (questionIds.length === 0) return result;
  const placeholders = questionIds.map(() => '?').join(',');
  const rows = db
    .prepare(
      `SELECT qt.question_id AS question_id,
              c.id AS major_id, c.name AS major_name, c.book_label AS book_label, c.subject AS subject,
              m.id AS minor_id, m.name AS minor_name
         FROM question_tags qt
         JOIN minor_categories m ON m.id = qt.minor_id
         JOIN major_categories c ON c.id = m.major_id
        WHERE qt.question_id IN (${placeholders})
        ORDER BY c.sort_order ASC, c.id ASC, m.id ASC`,
    )
    .all(...questionIds) as Array<{
    question_id: string;
    major_id: number | bigint;
    major_name: string;
    book_label: string;
    subject: Subject;
    minor_id: number | bigint;
    minor_name: string;
  }>;
  for (const row of rows) {
    const list = result.get(row.question_id) ?? [];
    list.push({
      major_id: Number(row.major_id),
      major_name: row.major_name,
      book_label: row.book_label,
      subject: row.subject,
      minor_id: Number(row.minor_id),
      minor_name: row.minor_name,
    });
    result.set(row.question_id, list);
  }
  return result;
}

function rowHasSvg(row: QuestionRow): boolean {
  return (
    (row.content_svg ?? '').trim() !== '' ||
    (row.key_idea_svg ?? '').trim() !== '' ||
    (row.standard_answer_svg ?? '').trim() !== ''
  );
}

function toSummary(row: QuestionRow, tags: QuestionTagView[]): QuestionSummary {
  const contentImages = parseImageRefsFromDb(row.content_images);
  const answerImages = parseImageRefsFromDb(row.answer_images);
  return {
    id: row.id,
    subject: row.subject,
    question_type: row.question_type,
    content_md: row.content_md,
    content_svg: row.content_svg,
    content_images: contentImages,
    error_type: row.error_type,
    error_note: row.error_note,
    source: row.source,
    mastery_score: Number(row.mastery_score),
    attempt_count: Number(row.attempt_count),
    last_practiced_at: row.last_practiced_at,
    created_at: row.created_at,
    updated_at: row.updated_at,
    deleted_at: row.deleted_at,
    has_image: contentImages.length > 0 || answerImages.length > 0,
    has_svg: rowHasSvg(row),
    tags,
  };
}

export function listAttemptLogs(db: Db, questionId: string): AttemptLogView[] {
  const rows = db
    .prepare(
      `SELECT id, question_id, button_history_json, annotation_json_asset_id, annotation_png_asset_id,
              draft_pages_json, ai_reply_md, suggested_error_type, score_delta, applied_score_delta, created_at
         FROM attempt_logs
        WHERE question_id = ?
        ORDER BY created_at ASC, rowid ASC`,
    )
    .all(questionId) as Array<{
    id: string;
    question_id: string;
    button_history_json: string | null;
    annotation_json_asset_id: string | null;
    annotation_png_asset_id: string | null;
    draft_pages_json: string | null;
    ai_reply_md: string | null;
    suggested_error_type: ErrorType | null;
    score_delta: number | bigint;
    applied_score_delta: number | bigint;
    created_at: string;
  }>;
  return rows.map((row) => ({
    id: row.id,
    question_id: row.question_id,
    button_history: parseJsonArray<string>(row.button_history_json),
    annotation_json_asset_id: row.annotation_json_asset_id,
    annotation_png_asset_id: row.annotation_png_asset_id,
    draft_pages: parseJsonArray<DraftPageRef>(row.draft_pages_json),
    ai_reply_md: row.ai_reply_md,
    suggested_error_type: row.suggested_error_type,
    score_delta: Number(row.score_delta),
    applied_score_delta: Number(row.applied_score_delta),
    created_at: row.created_at,
  }));
}

/**
 * 组合检索：FTS5 全文（>=3 字的检索词）+ 短词 LIKE 回退 + 科目/题型/知识点/错因/掌握度区间/含图/含SVG/日期。
 * 列表查询绝不读取 assets.data。
 */
export function searchQuestions(db: Db, rawFilters?: unknown): QuestionSearchResult {
  const filters = normalizeQuestionFilters(rawFilters);
  const where: string[] = [];
  const params: Array<string | number> = [];

  where.push(filters.deleted ? 'q.deleted_at IS NOT NULL' : 'q.deleted_at IS NULL');

  if (filters.subject !== undefined) {
    where.push('q.subject = ?');
    params.push(filters.subject);
  }
  if (filters.question_type !== undefined) {
    where.push('q.question_type = ?');
    params.push(filters.question_type);
  }
  if (filters.error_type !== undefined) {
    where.push('q.error_type = ?');
    params.push(filters.error_type);
  }
  if (filters.mastery_min !== undefined) {
    where.push('q.mastery_score >= ?');
    params.push(filters.mastery_min);
  }
  if (filters.mastery_max !== undefined) {
    where.push('q.mastery_score <= ?');
    params.push(filters.mastery_max);
  }
  if (filters.mastery_lt !== undefined) {
    where.push('q.mastery_score < ?');
    params.push(filters.mastery_lt);
  }
  if (filters.mastery_gt !== undefined) {
    where.push('q.mastery_score > ?');
    params.push(filters.mastery_gt);
  }
  if (filters.has_image !== undefined) {
    const clause = '(json_array_length(q.content_images) > 0 OR json_array_length(q.answer_images) > 0)';
    where.push(filters.has_image ? clause : `NOT ${clause}`);
  }
  if (filters.has_svg !== undefined) {
    const clause =
      "(COALESCE(trim(q.content_svg), '') <> '' OR COALESCE(trim(q.key_idea_svg), '') <> '' OR COALESCE(trim(q.standard_answer_svg), '') <> '')";
    where.push(filters.has_svg ? clause : `NOT ${clause}`);
  }
  if (filters.created_from !== undefined) {
    where.push('q.created_at >= ?');
    params.push(filters.created_from);
  }
  if (filters.created_to !== undefined) {
    where.push('q.created_at <= ?');
    params.push(filters.created_to);
  }
  if (filters.major_ids && filters.major_ids.length > 0) {
    const placeholders = filters.major_ids.map(() => '?').join(',');
    where.push(
      `EXISTS (SELECT 1 FROM question_tags qt JOIN minor_categories m ON m.id = qt.minor_id
                WHERE qt.question_id = q.id AND m.major_id IN (${placeholders}))`,
    );
    params.push(...filters.major_ids);
  }
  if (filters.minor_ids && filters.minor_ids.length > 0) {
    const placeholders = filters.minor_ids.map(() => '?').join(',');
    where.push(
      `EXISTS (SELECT 1 FROM question_tags qt
                WHERE qt.question_id = q.id AND qt.minor_id IN (${placeholders}))`,
    );
    params.push(...filters.minor_ids);
  }

  let ftsJoin = false;
  if (filters.q !== undefined) {
    const terms = filters.q.split(/\s+/).filter(Boolean);
    const allLongEnough = terms.length > 0 && terms.every((term) => [...term].length >= 3);
    if (allLongEnough) {
      ftsJoin = true;
      where.push('questions_fts MATCH ?');
      params.push(terms.map((term) => `"${term.replace(/"/g, '""')}"`).join(' '));
    } else if (terms.length > 0) {
      // trigram 分词无法覆盖 1–2 字检索词，退化为 LIKE（对 5 个索引字段做 AND 匹配）
      for (const term of terms) {
        const like = `%${escapeLike(term)}%`;
        where.push(
          `(q.content_md LIKE ? ESCAPE '\\' OR COALESCE(q.key_idea_md, '') LIKE ? ESCAPE '\\' ` +
            `OR COALESCE(q.standard_answer_md, '') LIKE ? ESCAPE '\\' ` +
            `OR COALESCE(q.error_note, '') LIKE ? ESCAPE '\\' ` +
            `OR COALESCE(q.source, '') LIKE ? ESCAPE '\\')`,
        );
        params.push(like, like, like, like, like);
      }
    }
  }

  const fromSql = `FROM questions q${ftsJoin ? ' JOIN questions_fts ON questions_fts.rowid = q.rowid' : ''}`;
  const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';

  const totalRow = db
    .prepare(`SELECT COUNT(*) AS n ${fromSql} ${whereSql}`)
    .get(...params) as { n: number | bigint };
  const total = Number(totalRow.n);

  let orderSql: string;
  if (filters.order_by !== undefined) {
    const direction = filters.order === 'asc' ? 'ASC' : 'DESC';
    orderSql = `q.${filters.order_by} ${direction}, q.id ASC`;
  } else if (ftsJoin) {
    orderSql = 'bm25(questions_fts) ASC, q.created_at DESC, q.id ASC';
  } else {
    orderSql = 'q.created_at DESC, q.id ASC';
  }

  const rows = db
    .prepare(
      `SELECT q.id, q.subject, q.question_type, q.content_md, q.content_svg, q.key_idea_svg,
              q.standard_answer_svg, q.content_images, q.answer_images, q.error_type, q.error_note,
              q.source, q.mastery_score, q.attempt_count, q.last_practiced_at, q.created_at,
              q.updated_at, q.deleted_at
         ${fromSql}
         ${whereSql}
        ORDER BY ${orderSql}
        LIMIT ? OFFSET ?`,
    )
    .all(...params, filters.limit, filters.offset) as unknown as QuestionRow[];

  const tagMap = hydrateQuestionTags(db, rows.map((row) => row.id));
  const items = rows.map((row) => toSummary(row, tagMap.get(row.id) ?? []));
  return { items, total, limit: filters.limit, offset: filters.offset };
}

export function getQuestion(db: Db, rawId: unknown): QuestionDetail {
  const id = requireQuestionId(rawId);
  const row = selectQuestionRow(db, id);
  if (!row) throw notFound(`题目不存在：${id}`, 'QUESTION_NOT_FOUND');
  const tags = hydrateQuestionTags(db, [id]).get(id) ?? [];
  const summary = toSummary(row, tags);
  return {
    ...summary,
    key_idea_md: row.key_idea_md,
    key_idea_svg: row.key_idea_svg,
    standard_answer_md: row.standard_answer_md,
    standard_answer_svg: row.standard_answer_svg,
    answer_images: parseImageRefsFromDb(row.answer_images),
    attempt_logs: listAttemptLogs(db, id),
  };
}

function nullableText(input: Record<string, unknown>, key: string, maxLength: number): string | null {
  const value = readNullableString(input, key, { allowEmpty: true, maxLength });
  return value ?? null;
}

function assertContentPresent(contentMd: string, contentSvg: string | null, contentImages: readonly unknown[]): void {
  if (contentMd.trim() !== '') return;
  if (contentSvg !== null && contentSvg.trim() !== '') return;
  if (contentImages.length > 0) return;
  throw badRequest(
    '题干内容不能为空：content_md、content_svg、content_images 至少需要提供一项',
    'EMPTY_QUESTION_CONTENT',
  );
}

export function createQuestion(db: Db, rawInput: unknown): QuestionDetail {
  const input = ensureRecord(rawInput);
  const subject = readEnum(input, 'subject', SUBJECTS, { required: true })! as Subject;
  const questionType = readString(input, 'question_type', {
    required: true,
    allowEmpty: false,
    maxLength: 64,
    trim: true,
  })!;
  if (!isValidQuestionType(subject, questionType)) {
    throw invalidArgument(`题型「${questionType}」不属于科目「${subject}」`, {
      subject,
      allowed_question_types: QUESTION_TYPES[subject],
    });
  }

  const contentMd = readString(input, 'content_md', { allowEmpty: true, maxLength: MAX_TEXT_LENGTH }) ?? '';
  const contentSvg = nullableText(input, 'content_svg', MAX_SVG_LENGTH);
  const contentImages =
    input.content_images === undefined || input.content_images === null
      ? []
      : normalizeImageRefsInput(input.content_images, 'content_images');
  const answerImages =
    input.answer_images === undefined || input.answer_images === null
      ? []
      : normalizeImageRefsInput(input.answer_images, 'answer_images');

  let errorType: ErrorType | null = null;
  if (input.error_type !== undefined && input.error_type !== null) {
    errorType = readEnum(input, 'error_type', ERROR_TYPES, { required: true })! as ErrorType;
  }
  const errorNote = nullableText(input, 'error_note', MAX_SHORT_TEXT_LENGTH);
  const keyIdeaMd = nullableText(input, 'key_idea_md', MAX_TEXT_LENGTH);
  const keyIdeaSvg = nullableText(input, 'key_idea_svg', MAX_SVG_LENGTH);
  const standardAnswerMd = nullableText(input, 'standard_answer_md', MAX_TEXT_LENGTH);
  const standardAnswerSvg = nullableText(input, 'standard_answer_svg', MAX_SVG_LENGTH);
  const source = nullableText(input, 'source', 1000);
  const masteryScore = readNumber(input, 'mastery_score') ?? 0;

  let minorIds: number[] = [];
  if (input.minor_ids !== undefined && input.minor_ids !== null) {
    const parsed = readIntegerArray(input, 'minor_ids', { maxItems: 100 });
    minorIds = validateMinorIds(db, parsed ?? []);
  }

  assertContentPresent(contentMd, contentSvg, contentImages);
  validateImageAssetRefs(db, contentImages, 'question_image', 'content_images');
  validateImageAssetRefs(db, answerImages, 'answer_image', 'answer_images');

  const id = randomUUID();
  const now = nowIso();

  withTransaction(db, () => {
    db.prepare(
      `INSERT INTO questions (
         id, subject, question_type, content_md, content_svg, content_images,
         error_type, error_note, key_idea_md, key_idea_svg, standard_answer_md, standard_answer_svg,
         answer_images, source, mastery_score, attempt_count, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
    ).run(
      id,
      subject,
      questionType,
      contentMd,
      contentSvg,
      JSON.stringify(contentImages),
      errorType,
      errorNote,
      keyIdeaMd,
      keyIdeaSvg,
      standardAnswerMd,
      standardAnswerSvg,
      JSON.stringify(answerImages),
      source,
      masteryScore,
      now,
      now,
    );

    const insertTag = db.prepare('INSERT INTO question_tags (question_id, minor_id) VALUES (?, ?)');
    for (const minorId of minorIds) insertTag.run(id, minorId);
  });

  return getQuestion(db, id);
}

const UPDATABLE_QUESTION_FIELDS = [
  'subject',
  'question_type',
  'content_md',
  'content_svg',
  'content_images',
  'error_type',
  'error_note',
  'key_idea_md',
  'key_idea_svg',
  'standard_answer_md',
  'standard_answer_svg',
  'answer_images',
  'source',
  'mastery_score',
  'minor_ids',
] as const;

export function updateQuestion(db: Db, rawId: unknown, rawPatch: unknown): QuestionDetail {
  const id = requireQuestionId(rawId);
  const existing = selectQuestionRow(db, id);
  if (!existing) throw notFound(`题目不存在：${id}`, 'QUESTION_NOT_FOUND');
  if (existing.deleted_at !== null) {
    throw conflict('题目在回收站中，恢复后才能修改', 'QUESTION_DELETED', { id });
  }

  const patch = ensureRecord(rawPatch, '更新内容');
  const allowed = new Set<string>(UPDATABLE_QUESTION_FIELDS);
  const unknownKeys = Object.keys(patch).filter((key) => !allowed.has(key));
  if (unknownKeys.length > 0) {
    throw invalidArgument(`不支持修改的字段：${unknownKeys.join(', ')}`, {
      allowed_fields: [...UPDATABLE_QUESTION_FIELDS],
    });
  }

  const has = (key: string): boolean => hasOwn(patch, key) && patch[key] !== undefined;

  let subject = existing.subject;
  let questionType = existing.question_type;
  let contentMd = existing.content_md;
  let contentSvg = existing.content_svg;
  let contentImages = parseImageRefsFromDb(existing.content_images);
  let answerImages = parseImageRefsFromDb(existing.answer_images);
  let errorType = existing.error_type;
  let errorNote = existing.error_note;
  let keyIdeaMd = existing.key_idea_md;
  let keyIdeaSvg = existing.key_idea_svg;
  let standardAnswerMd = existing.standard_answer_md;
  let standardAnswerSvg = existing.standard_answer_svg;
  let source = existing.source;
  let masteryScore = Number(existing.mastery_score);
  let minorIds: number[] | undefined;
  let imagesChanged = false;

  const setClauses: string[] = [];
  const setParams: Array<string | number | null> = [];

  if (has('subject')) {
    subject = readEnum(patch, 'subject', SUBJECTS, { required: true })! as Subject;
    setClauses.push('subject = ?');
    setParams.push(subject);
  }
  if (has('question_type')) {
    questionType = readString(patch, 'question_type', {
      required: true,
      allowEmpty: false,
      maxLength: 64,
      trim: true,
    })!;
    setClauses.push('question_type = ?');
    setParams.push(questionType);
  }
  if (!isValidQuestionType(subject, questionType)) {
    throw invalidArgument(`题型「${questionType}」不属于科目「${subject}」`, {
      subject,
      allowed_question_types: QUESTION_TYPES[subject],
    });
  }
  if (has('content_md')) {
    if (patch.content_md === null) throw invalidArgument('content_md 不能为 null');
    contentMd = readString(patch, 'content_md', { required: true, allowEmpty: true, maxLength: MAX_TEXT_LENGTH })!;
    setClauses.push('content_md = ?');
    setParams.push(contentMd);
  }
  if (has('content_svg')) {
    contentSvg = nullableText(patch, 'content_svg', MAX_SVG_LENGTH);
    setClauses.push('content_svg = ?');
    setParams.push(contentSvg);
  }
  if (has('content_images')) {
    if (patch.content_images === null) throw invalidArgument('content_images 不能为 null');
    contentImages = normalizeImageRefsInput(patch.content_images, 'content_images');
    imagesChanged = true;
    setClauses.push('content_images = ?');
    setParams.push(JSON.stringify(contentImages));
  }
  if (has('answer_images')) {
    if (patch.answer_images === null) throw invalidArgument('answer_images 不能为 null');
    answerImages = normalizeImageRefsInput(patch.answer_images, 'answer_images');
    imagesChanged = true;
    setClauses.push('answer_images = ?');
    setParams.push(JSON.stringify(answerImages));
  }
  if (has('error_type')) {
    if (patch.error_type === null) {
      errorType = null;
    } else {
      errorType = readEnum(patch, 'error_type', ERROR_TYPES, { required: true })! as ErrorType;
    }
    setClauses.push('error_type = ?');
    setParams.push(errorType);
  }
  if (has('error_note')) {
    errorNote = nullableText(patch, 'error_note', MAX_SHORT_TEXT_LENGTH);
    setClauses.push('error_note = ?');
    setParams.push(errorNote);
  }
  if (has('key_idea_md')) {
    keyIdeaMd = nullableText(patch, 'key_idea_md', MAX_TEXT_LENGTH);
    setClauses.push('key_idea_md = ?');
    setParams.push(keyIdeaMd);
  }
  if (has('key_idea_svg')) {
    keyIdeaSvg = nullableText(patch, 'key_idea_svg', MAX_SVG_LENGTH);
    setClauses.push('key_idea_svg = ?');
    setParams.push(keyIdeaSvg);
  }
  if (has('standard_answer_md')) {
    standardAnswerMd = nullableText(patch, 'standard_answer_md', MAX_TEXT_LENGTH);
    setClauses.push('standard_answer_md = ?');
    setParams.push(standardAnswerMd);
  }
  if (has('standard_answer_svg')) {
    standardAnswerSvg = nullableText(patch, 'standard_answer_svg', MAX_SVG_LENGTH);
    setClauses.push('standard_answer_svg = ?');
    setParams.push(standardAnswerSvg);
  }
  if (has('source')) {
    source = nullableText(patch, 'source', 1000);
    setClauses.push('source = ?');
    setParams.push(source);
  }
  if (has('mastery_score')) {
    masteryScore = readNumber(patch, 'mastery_score', { required: true })!;
    setClauses.push('mastery_score = ?');
    setParams.push(masteryScore);
  }
  if (has('minor_ids')) {
    if (patch.minor_ids === null) throw invalidArgument('minor_ids 不能为 null');
    const parsed = readIntegerArray(patch, 'minor_ids', { maxItems: 100 });
    minorIds = validateMinorIds(db, parsed ?? []);
  }

  assertContentPresent(contentMd, contentSvg, contentImages);
  if (imagesChanged) {
    validateImageAssetRefs(db, contentImages, 'question_image', 'content_images');
    validateImageAssetRefs(db, answerImages, 'answer_image', 'answer_images');
  }

  if (setClauses.length === 0 && minorIds === undefined) {
    throw invalidArgument('没有可更新的字段');
  }

  setClauses.push('updated_at = ?');
  setParams.push(nowIso());

  withTransaction(db, () => {
    db.prepare(`UPDATE questions SET ${setClauses.join(', ')} WHERE id = ?`).run(...setParams, id);
    if (minorIds !== undefined) {
      db.prepare('DELETE FROM question_tags WHERE question_id = ?').run(id);
      const insertTag = db.prepare('INSERT INTO question_tags (question_id, minor_id) VALUES (?, ?)');
      for (const minorId of minorIds) insertTag.run(id, minorId);
    }
  });

  return getQuestion(db, id);
}

export function softDeleteQuestion(db: Db, rawId: unknown): QuestionDetail {
  const id = requireQuestionId(rawId);
  const existing = selectQuestionRow(db, id);
  if (!existing) throw notFound(`题目不存在：${id}`, 'QUESTION_NOT_FOUND');
  if (existing.deleted_at === null) {
    const now = nowIso();
    db.prepare('UPDATE questions SET deleted_at = ?, updated_at = ? WHERE id = ?').run(now, now, id);
  }
  return getQuestion(db, id);
}

export function restoreQuestion(db: Db, rawId: unknown): QuestionDetail {
  const id = requireQuestionId(rawId);
  const existing = selectQuestionRow(db, id);
  if (!existing) throw notFound(`题目不存在：${id}`, 'QUESTION_NOT_FOUND');
  if (existing.deleted_at !== null) {
    db.prepare('UPDATE questions SET deleted_at = NULL, updated_at = ? WHERE id = ?').run(nowIso(), id);
  }
  return getQuestion(db, id);
}

export function purgeQuestion(db: Db, rawId: unknown): PurgeResult & { question_id: string } {
  const id = requireQuestionId(rawId);
  const existing = selectQuestionRow(db, id);
  if (!existing) throw notFound(`题目不存在：${id}`, 'QUESTION_NOT_FOUND');
  if (existing.deleted_at === null) {
    throw conflict('只能永久删除回收站中的题目；请先调用 soft_delete_question 软删除', 'QUESTION_NOT_DELETED', {
      id,
    });
  }

  return withTransaction(db, () => {
    const result = db.prepare('DELETE FROM questions WHERE id = ? AND deleted_at IS NOT NULL').run(id);
    const gc = collectOrphanAssets(db);
    return { question_id: id, purged_questions: Number(result.changes), ...gc };
  });
}

export function emptyRecycleBin(db: Db): PurgeResult {
  return withTransaction(db, () => {
    const result = db.prepare('DELETE FROM questions WHERE deleted_at IS NOT NULL').run();
    const gc = collectOrphanAssets(db);
    return { purged_questions: Number(result.changes), ...gc };
  });
}
