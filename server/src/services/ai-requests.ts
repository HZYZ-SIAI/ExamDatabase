import { randomUUID } from 'node:crypto';
import {
  ERROR_TYPES,
  HELP_ACTION_TYPES,
  HELP_REQUEST_STATUSES,
  SCORE_DELTAS,
  type AssetKind,
  type ErrorType,
  type HelpActionType,
  type HelpRequestStatus,
  type Subject,
} from '../../../shared/constants.ts';
import { badRequest, conflict, notFound } from '../errors.ts';
import { type Db, type DbHandle, withTransaction } from '../db/sqlite.ts';
import type { EventBus } from '../realtime/event-bus.ts';
import { findAssetKindProblems, getAssetBlob, getAssetMeta } from './assets.ts';
import {
  getQuestion,
  listAttemptLogs,
  type AttemptLogView,
  type DraftPageRef,
  type QuestionDetail,
} from './questions.ts';
import {
  ensureRecord,
  hasOwn,
  invalidArgument,
  nowIso,
  parseJsonArray,
  readEnum,
  readNullableString,
  readNumber,
  readString,
  readStringArray,
} from '../util/validate.ts';

export interface AiRequestRecord {
  id: string;
  question_id: string;
  action_type: HelpActionType;
  status: HelpRequestStatus;
  user_note: string | null;
  annotation_png_asset_id: string | null;
  annotation_json_asset_id: string | null;
  draft_png_asset_ids: string[];
  draft_pages: DraftPageRef[];
  ai_reply_md: string | null;
  suggested_error_type: ErrorType | null;
  suggested_score_delta: number | null;
  attempt_log_id: string | null;
  created_at: string;
  updated_at: string;
  answered_at: string | null;
}

export interface AiRequestListItem extends AiRequestRecord {
  question_subject: Subject | null;
  question_type: string | null;
  question_preview: string;
  question_deleted_at: string | null;
  image_count: number;
}

export interface HelpImageMeta {
  label: string;
  asset_id: string;
  kind: AssetKind;
  mime_type: string;
  size_bytes: number;
}

export interface HelpRequestDetail {
  request: AiRequestRecord;
  question: QuestionDetail;
  session_button_history: string[];
  images: HelpImageMeta[];
}

export interface HelpRequestRich extends HelpRequestDetail {
  image_contents: Array<{
    label: string;
    asset_id: string;
    mime_type: string;
    data_base64: string;
  }>;
}

export interface SubmitReplyResult {
  request: AiRequestRecord;
  attempt_log: AttemptLogView | null;
  applied_score_delta: number | null;
  score_delta: number | null;
  hint_used: boolean;
  rule_adjusted: boolean;
  mastery_score: number | null;
  attempt_count: number | null;
  question_id: string;
}

interface AiRequestRow {
  id: string;
  question_id: string;
  action_type: HelpActionType;
  status: HelpRequestStatus;
  user_note: string | null;
  annotation_png_asset_id: string | null;
  annotation_json_asset_id: string | null;
  draft_png_asset_ids_json: string | null;
  draft_pages_json: string | null;
  ai_reply_md: string | null;
  suggested_error_type: ErrorType | null;
  suggested_score_delta: number | bigint | null;
  attempt_log_id: string | null;
  created_at: string;
  updated_at: string;
  answered_at: string | null;
}

function rowToRecord(row: AiRequestRow): AiRequestRecord {
  const draftPages = parseJsonArray<unknown>(row.draft_pages_json).flatMap((item) => {
    if (typeof item !== 'object' || item === null) return [];
    const page = item as Record<string, unknown>;
    if (typeof page.page_index !== 'number') return [];
    return [
      {
        page_index: page.page_index,
        json_asset_id: typeof page.json_asset_id === 'string' ? page.json_asset_id : null,
        png_asset_id: typeof page.png_asset_id === 'string' ? page.png_asset_id : null,
      },
    ];
  });
  const pngIds = parseJsonArray<unknown>(row.draft_png_asset_ids_json).filter(
    (item): item is string => typeof item === 'string',
  );
  return {
    id: row.id,
    question_id: row.question_id,
    action_type: row.action_type,
    status: row.status,
    user_note: row.user_note,
    annotation_png_asset_id: row.annotation_png_asset_id,
    annotation_json_asset_id: row.annotation_json_asset_id,
    draft_png_asset_ids: pngIds,
    draft_pages: draftPages,
    ai_reply_md: row.ai_reply_md,
    suggested_error_type: row.suggested_error_type,
    suggested_score_delta: row.suggested_score_delta === null ? null : Number(row.suggested_score_delta),
    attempt_log_id: row.attempt_log_id,
    created_at: row.created_at,
    updated_at: row.updated_at,
    answered_at: row.answered_at,
  };
}

function selectRequestRow(db: Db, id: string): AiRequestRow | undefined {
  return db.prepare('SELECT * FROM ai_requests WHERE id = ?').get(id) as AiRequestRow | undefined;
}

function requireRequestRecord(db: Db, id: string): AiRequestRecord {
  const row = selectRequestRow(db, id);
  if (!row) throw notFound(`AI 求助请求不存在：${id}`, 'HELP_REQUEST_NOT_FOUND');
  return rowToRecord(row);
}

function requireRequestId(raw: unknown): string {
  return readString({ id: raw }, 'id', { required: true, allowEmpty: false, maxLength: 100, trim: true })!;
}

interface DraftPagesParseResult {
  pages: DraftPageRef[];
  pngIds: string[];
}

function parseDraftPages(input: Record<string, unknown>): DraftPagesParseResult {
  if (hasOwn(input, 'draft_pages') && input.draft_pages !== undefined && input.draft_pages !== null) {
    if (!Array.isArray(input.draft_pages)) throw invalidArgument('draft_pages 必须是数组');
    if (input.draft_pages.length > 50) throw invalidArgument('draft_pages 最多包含 50 页');
    const seen = new Set<number>();
    const pages: DraftPageRef[] = [];
    input.draft_pages.forEach((item, index) => {
      if (typeof item !== 'object' || item === null || Array.isArray(item)) {
        throw invalidArgument(`draft_pages[${index}] 必须是对象`);
      }
      const page = item as Record<string, unknown>;
      const pageIndex = page.page_index;
      if (typeof pageIndex !== 'number' || !Number.isInteger(pageIndex) || pageIndex < 0 || pageIndex > 999) {
        throw invalidArgument(`draft_pages[${index}].page_index 必须是 0–999 的整数`);
      }
      if (seen.has(pageIndex)) throw invalidArgument(`draft_pages 中 page_index 重复：${pageIndex}`);
      seen.add(pageIndex);

      let jsonAssetId: string | null = null;
      if (page.json_asset_id !== undefined && page.json_asset_id !== null) {
        if (typeof page.json_asset_id !== 'string' || page.json_asset_id.trim() === '') {
          throw invalidArgument(`draft_pages[${index}].json_asset_id 必须是非空字符串或 null`);
        }
        jsonAssetId = page.json_asset_id.trim();
      }
      let pngAssetId: string | null = null;
      if (page.png_asset_id !== undefined && page.png_asset_id !== null) {
        if (typeof page.png_asset_id !== 'string' || page.png_asset_id.trim() === '') {
          throw invalidArgument(`draft_pages[${index}].png_asset_id 必须是非空字符串或 null`);
        }
        pngAssetId = page.png_asset_id.trim();
      }
      pages.push({ page_index: pageIndex, json_asset_id: jsonAssetId, png_asset_id: pngAssetId });
    });
    pages.sort((a, b) => a.page_index - b.page_index);
    const pngIds = pages
      .map((page) => page.png_asset_id)
      .filter((id): id is string => typeof id === 'string' && id.length > 0);
    return { pages, pngIds };
  }

  if (hasOwn(input, 'draft_png_asset_ids') && input.draft_png_asset_ids !== undefined && input.draft_png_asset_ids !== null) {
    const ids = readStringArray(input, 'draft_png_asset_ids', { maxItems: 50 }) ?? [];
    const pages = ids.map((id, index) => ({
      page_index: index,
      json_asset_id: null as string | null,
      png_asset_id: id,
    }));
    return { pages, pngIds: ids };
  }

  return { pages: [], pngIds: [] };
}

function validateHelpAssets(
  db: Db,
  annotationPngId: string | null,
  annotationJsonId: string | null,
  pages: readonly DraftPageRef[],
): void {
  const refs: Array<{ id: string; expectedKind: AssetKind }> = [];
  if (annotationPngId) refs.push({ id: annotationPngId, expectedKind: 'annotation_png' });
  if (annotationJsonId) refs.push({ id: annotationJsonId, expectedKind: 'annotation_json' });
  for (const page of pages) {
    if (page.png_asset_id) refs.push({ id: page.png_asset_id, expectedKind: 'draft_png' });
    if (page.json_asset_id) refs.push({ id: page.json_asset_id, expectedKind: 'draft_json' });
  }
  const problems = findAssetKindProblems(db, refs);
  if (problems.length > 0) {
    throw badRequest('求助请求引用的资源不存在或类型不符', 'INVALID_ASSET_REFERENCE', { problems });
  }
}

/** 创建求助 / 提交请求（状态 pending） */
export function createRequest(db: Db, rawInput: unknown): AiRequestRecord {
  const input = ensureRecord(rawInput);
  const questionId = readString(input, 'question_id', { required: true, allowEmpty: false, maxLength: 100, trim: true })!;
  const actionType = readEnum(input, 'action_type', HELP_ACTION_TYPES, { required: true })! as HelpActionType;
  const userNoteRaw = readNullableString(input, 'user_note', { allowEmpty: true, maxLength: 4000 });
  const userNote = userNoteRaw === undefined || userNoteRaw === null || userNoteRaw.trim() === '' ? null : userNoteRaw;

  const annotationPngId =
    readNullableString(input, 'annotation_png_asset_id', { allowEmpty: false, maxLength: 100, trim: true }) ?? null;
  const annotationJsonId =
    readNullableString(input, 'annotation_json_asset_id', { allowEmpty: false, maxLength: 100, trim: true }) ?? null;

  const { pages, pngIds } = parseDraftPages(input);

  const questionRow = db.prepare('SELECT id, deleted_at FROM questions WHERE id = ?').get(questionId) as
    | { id: string; deleted_at: string | null }
    | undefined;
  if (!questionRow) throw notFound(`题目不存在：${questionId}`, 'QUESTION_NOT_FOUND');
  if (questionRow.deleted_at !== null) {
    throw conflict('题目在回收站中，无法发起求助请求', 'QUESTION_DELETED', { id: questionId });
  }

  validateHelpAssets(db, annotationPngId, annotationJsonId, pages);

  const id = randomUUID();
  const now = nowIso();
  db.prepare(
    `INSERT INTO ai_requests (
       id, question_id, action_type, status, user_note,
       annotation_png_asset_id, annotation_json_asset_id,
       draft_png_asset_ids_json, draft_pages_json, created_at, updated_at
     ) VALUES (?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    questionId,
    actionType,
    userNote,
    annotationPngId,
    annotationJsonId,
    JSON.stringify(pngIds),
    JSON.stringify(pages),
    now,
    now,
  );

  return requireRequestRecord(db, id);
}

function previewFromContent(contentMd: string | null): string {
  const collapsed = (contentMd ?? '').replace(/\s+/g, ' ').trim();
  if (collapsed === '') return '（无文字题干 / SVG 或图片题）';
  return collapsed.length > 80 ? `${collapsed.slice(0, 80)}…` : collapsed;
}

/** 列出求助队列（可按 status / question_id 过滤）；pending / processing 按先来先服务升序 */
export function listRequests(db: Db, rawFilter?: unknown): AiRequestListItem[] {
  const filter = rawFilter === undefined || rawFilter === null ? {} : ensureRecord(rawFilter);
  const where: string[] = [];
  const params: Array<string | number> = [];

  let status: HelpRequestStatus | undefined;
  if (hasOwn(filter, 'status') && filter.status !== undefined && filter.status !== null && filter.status !== '') {
    if (typeof filter.status !== 'string') throw invalidArgument('status 必须是字符串');
    if (!(HELP_REQUEST_STATUSES as readonly string[]).includes(filter.status)) {
      throw invalidArgument(`status 必须是以下取值之一：${HELP_REQUEST_STATUSES.join(' / ')}`);
    }
    status = filter.status as HelpRequestStatus;
    where.push('r.status = ?');
    params.push(status);
  }

  if (hasOwn(filter, 'question_id') && filter.question_id !== undefined && filter.question_id !== null && filter.question_id !== '') {
    if (typeof filter.question_id !== 'string') throw invalidArgument('question_id 必须是字符串');
    where.push('r.question_id = ?');
    params.push(filter.question_id.trim());
  }

  let limit = 50;
  if (hasOwn(filter, 'limit') && filter.limit !== undefined && filter.limit !== null && filter.limit !== '') {
    const numeric =
      typeof filter.limit === 'number'
        ? filter.limit
        : typeof filter.limit === 'string'
          ? Number(filter.limit.trim())
          : Number.NaN;
    if (!Number.isInteger(numeric) || numeric < 1) throw invalidArgument('limit 必须是正整数');
    limit = Math.min(numeric, 200);
  }

  const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const ascending = status === undefined || status === 'pending' || status === 'processing';
  const direction = ascending ? 'ASC' : 'DESC';

  const rows = db
    .prepare(
      `SELECT r.*,
              q.subject AS q_subject, q.question_type AS q_question_type,
              q.content_md AS q_content_md, q.deleted_at AS q_deleted_at
         FROM ai_requests r
         LEFT JOIN questions q ON q.id = r.question_id
         ${whereSql}
        ORDER BY r.created_at ${direction}, r.rowid ${direction}
        LIMIT ?`,
    )
    .all(...params, limit) as unknown as Array<
    AiRequestRow & {
      q_subject: Subject | null;
      q_question_type: string | null;
      q_content_md: string | null;
      q_deleted_at: string | null;
    }
  >;

  return rows.map((row) => {
    const record = rowToRecord(row);
    const imageCount =
      (record.annotation_png_asset_id ? 1 : 0) +
      (record.draft_png_asset_ids.length > 0
        ? record.draft_png_asset_ids.length
        : record.draft_pages.filter((page) => page.png_asset_id !== null).length);
    return {
      ...record,
      question_subject: row.q_subject ?? null,
      question_type: row.q_question_type ?? null,
      question_preview: previewFromContent(row.q_content_md),
      question_deleted_at: row.q_deleted_at ?? null,
      image_count: imageCount,
    };
  });
}

export function listPendingRequests(db: Db): AiRequestListItem[] {
  return listRequests(db, { status: 'pending' });
}

export function getRequest(db: Db, rawId: unknown): AiRequestRecord {
  return requireRequestRecord(db, requireRequestId(rawId));
}

export function cancelRequest(db: Db, rawId: unknown): AiRequestRecord {
  const id = requireRequestId(rawId);
  const row = selectRequestRow(db, id);
  if (!row) throw notFound(`AI 求助请求不存在：${id}`, 'HELP_REQUEST_NOT_FOUND');
  if (row.status !== 'pending' && row.status !== 'processing') {
    throw conflict(`当前状态为 ${row.status}，无法取消`, 'HELP_REQUEST_NOT_CANCELLABLE', { status: row.status });
  }
  db.prepare("UPDATE ai_requests SET status = 'cancelled', updated_at = ? WHERE id = ?").run(nowIso(), id);
  return requireRequestRecord(db, id);
}

/** 追加补充留言（仅 pending / processing 状态允许；已完成 / 已取消返回冲突） */
export function appendRequestNote(db: Db, rawInput: unknown): AiRequestRecord {
  const input = ensureRecord(rawInput);
  const requestId = readString(input, 'request_id', {
    required: true,
    allowEmpty: false,
    maxLength: 100,
    trim: true,
  })!;
  const note = readString(input, 'note', { required: true, allowEmpty: false, maxLength: 2000 })!;
  return withTransaction(db, () => {
    const row = selectRequestRow(db, requestId);
    if (!row) throw notFound(`AI 求助请求不存在：${requestId}`, 'HELP_REQUEST_NOT_FOUND');
    if (row.status !== 'pending' && row.status !== 'processing') {
      throw conflict(`当前状态为 ${row.status}，无法补充留言`, 'HELP_REQUEST_NOT_PENDING', {
        status: row.status,
      });
    }
    const existing = row.user_note?.trim() ?? '';
    const appended = existing ? `${existing}\n[补充] ${note.trim()}` : `[补充] ${note.trim()}`;
    db.prepare('UPDATE ai_requests SET user_note = ?, updated_at = ? WHERE id = ?').run(
      appended,
      nowIso(),
      requestId,
    );
    return requireRequestRecord(db, requestId);
  });
}

/**
 * 本次练习会话的按钮历史：取「最近一次 attempt_log 之后」的所有求助请求动作序列。
 * submit 回复落库时传入当前 request id，确保当前 submit 一定被包含。
 */
export function computeSessionButtonHistory(db: Db, questionId: string, extraRequestId?: string): string[] {
  const lastLog = db
    .prepare('SELECT created_at FROM attempt_logs WHERE question_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1')
    .get(questionId) as { created_at: string } | undefined;

  const rows = db
    .prepare('SELECT id, action_type, created_at FROM ai_requests WHERE question_id = ? ORDER BY created_at ASC, rowid ASC')
    .all(questionId) as Array<{ id: string; action_type: string; created_at: string }>;

  const history: string[] = [];
  for (const row of rows) {
    if (!lastLog || row.created_at > lastLog.created_at || row.id === extraRequestId) {
      history.push(row.action_type);
    }
  }
  return history;
}

function getAttemptLogById(db: Db, attemptLogId: string, questionId: string): AttemptLogView | null {
  return listAttemptLogs(db, questionId).find((log) => log.id === attemptLogId) ?? null;
}

/**
 * 回写 AI 回复：状态 → answered；当 action_type = submit 时：
 *   - 落一条不可覆写的 attempt_logs 留档（button_history / 批注 / 草稿页映射 / AI 点评 / 错因 / 分值）
 *   - 更新题目 mastery_score、attempt_count、last_practiced_at、error_type
 *   - 服务端兜底掌握度规则：若本次历史触发过 no_idea / stuck 且 AI 建议 +1.0，实际生效钳制为 +0.5
 */
export function submitHelpReply(db: Db, rawInput: unknown): SubmitReplyResult {
  const input = ensureRecord(rawInput);
  const requestId = readString(input, 'request_id', {
    required: true,
    allowEmpty: false,
    maxLength: 100,
    trim: true,
  })!;
  const replyMd = readString(input, 'reply_md', {
    required: true,
    allowEmpty: false,
    maxLength: 100_000,
  })!;

  let suggestedErrorType: ErrorType | null = null;
  if (input.suggested_error_type !== undefined && input.suggested_error_type !== null) {
    suggestedErrorType = readEnum(input, 'suggested_error_type', ERROR_TYPES, { required: true })! as ErrorType;
  }

  let suggestedScoreDelta: number | null = null;
  if (input.suggested_score_delta !== undefined && input.suggested_score_delta !== null) {
    const delta = readNumber(input, 'suggested_score_delta', { required: true })!;
    if (!(SCORE_DELTAS as readonly number[]).includes(delta)) {
      throw invalidArgument(`suggested_score_delta 必须是以下取值之一：${SCORE_DELTAS.join(' / ')}`);
    }
    suggestedScoreDelta = delta;
  }

  return withTransaction(db, () => {
    const requestRow = selectRequestRow(db, requestId);
    if (!requestRow) throw notFound(`AI 求助请求不存在：${requestId}`, 'HELP_REQUEST_NOT_FOUND');
    if (requestRow.status !== 'pending' && requestRow.status !== 'processing') {
      throw conflict(`求助请求状态为 ${requestRow.status}，无法回复`, 'HELP_REQUEST_NOT_PENDING', {
        status: requestRow.status,
      });
    }

    const request = rowToRecord(requestRow);
    const now = nowIso();
    db.prepare(
      `UPDATE ai_requests
          SET status = 'answered', ai_reply_md = ?, suggested_error_type = ?, suggested_score_delta = ?,
              updated_at = ?, answered_at = ?
        WHERE id = ?`,
    ).run(replyMd, suggestedErrorType, suggestedScoreDelta, now, now, requestId);

    if (request.action_type !== 'submit') {
      const updated = requireRequestRecord(db, requestId);
      return {
        request: updated,
        attempt_log: null,
        applied_score_delta: null,
        score_delta: null,
        hint_used: false,
        rule_adjusted: false,
        mastery_score: null,
        attempt_count: null,
        question_id: request.question_id,
      };
    }

    const questionRow = db
      .prepare('SELECT id, mastery_score, attempt_count FROM questions WHERE id = ?')
      .get(request.question_id) as
      | { id: string; mastery_score: number | bigint; attempt_count: number | bigint }
      | undefined;
    if (!questionRow) {
      throw notFound(`题目不存在（可能已被永久删除）：${request.question_id}`, 'QUESTION_NOT_FOUND');
    }

    const buttonHistory = computeSessionButtonHistory(db, request.question_id, requestId);
    const hintUsed = buttonHistory.some((action) => action === 'no_idea' || action === 'stuck');
    const baseDelta = suggestedScoreDelta ?? 0;
    const appliedDelta = hintUsed && baseDelta === 1 ? 0.5 : baseDelta;
    const ruleAdjusted = appliedDelta !== baseDelta;

    const attemptLogId = randomUUID();
    db.prepare(
      `INSERT INTO attempt_logs (
         id, question_id, button_history_json, annotation_json_asset_id, annotation_png_asset_id,
         draft_pages_json, ai_reply_md, suggested_error_type, score_delta, applied_score_delta, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      attemptLogId,
      request.question_id,
      JSON.stringify(buttonHistory),
      request.annotation_json_asset_id,
      request.annotation_png_asset_id,
      JSON.stringify(request.draft_pages),
      replyMd,
      suggestedErrorType,
      baseDelta,
      appliedDelta,
      now,
    );

    db.prepare('UPDATE ai_requests SET attempt_log_id = ? WHERE id = ?').run(attemptLogId, requestId);

    db.prepare(
      `UPDATE questions
          SET mastery_score = mastery_score + ?,
              attempt_count = attempt_count + 1,
              last_practiced_at = ?,
              updated_at = ?,
              error_type = COALESCE(?, error_type)
        WHERE id = ?`,
    ).run(appliedDelta, now, now, suggestedErrorType, request.question_id);

    const updatedQuestion = db
      .prepare('SELECT mastery_score, attempt_count FROM questions WHERE id = ?')
      .get(request.question_id) as { mastery_score: number | bigint; attempt_count: number | bigint };

    return {
      request: requireRequestRecord(db, requestId),
      attempt_log: getAttemptLogById(db, attemptLogId, request.question_id),
      applied_score_delta: appliedDelta,
      score_delta: baseDelta,
      hint_used: hintUsed,
      rule_adjusted: ruleAdjusted,
      mastery_score: Number(updatedQuestion.mastery_score),
      attempt_count: Number(updatedQuestion.attempt_count),
      question_id: request.question_id,
    };
  });
}

function buildHelpImages(db: Db, record: AiRequestRecord): HelpImageMeta[] {
  const entries: Array<{ label: string; assetId: string }> = [];
  if (record.annotation_png_asset_id) {
    entries.push({ label: '题干叠加批注合成图（含手写批注）', assetId: record.annotation_png_asset_id });
  }
  if (record.draft_pages.length > 0) {
    for (const page of record.draft_pages) {
      if (page.png_asset_id) {
        entries.push({ label: `草稿纸第 ${page.page_index + 1} 页`, assetId: page.png_asset_id });
      }
    }
  } else {
    record.draft_png_asset_ids.forEach((assetId, index) => {
      entries.push({ label: `草稿纸第 ${index + 1} 页`, assetId });
    });
  }

  const images: HelpImageMeta[] = [];
  for (const entry of entries) {
    const meta = getAssetMeta(db, entry.assetId);
    if (!meta) continue;
    images.push({
      label: entry.label,
      asset_id: meta.id,
      kind: meta.kind,
      mime_type: meta.mime_type,
      size_bytes: meta.size_bytes,
    });
  }
  return images;
}

/** 求助请求上下文（不含图片二进制）：题目全文、知识标签、历史留档、本次按钮历史、图片清单 */
export function getHelpRequestDetail(db: Db, rawId: unknown): HelpRequestDetail {
  const record = requireRequestRecord(db, requireRequestId(rawId));
  const question = getQuestion(db, record.question_id);
  const sessionButtonHistory = computeSessionButtonHistory(db, record.question_id, record.id);
  const images = buildHelpImages(db, record);
  return { request: record, question, session_button_history: sessionButtonHistory, images };
}

/** 供多模态 AI 使用的完整上下文：附加 Base64 编码的批注 PNG / 草稿纸 PNG */
export function getHelpRequestRich(db: Db, rawId: unknown): HelpRequestRich {
  const detail = getHelpRequestDetail(db, rawId);
  const imageContents: HelpRequestRich['image_contents'] = [];
  for (const image of detail.images) {
    const blob = getAssetBlob(db, image.asset_id);
    if (!blob) continue;
    imageContents.push({
      label: image.label,
      asset_id: image.asset_id,
      mime_type: blob.mime_type,
      data_base64: Buffer.from(blob.data).toString('base64'),
    });
  }
  return { ...detail, image_contents: imageContents };
}

interface Waiter {
  finish: (value: AiRequestRecord | null) => void;
  signal?: AbortSignal;
}

/**
 * 求助队列运行时中心：
 *   - 创建 / 取消 / 回复时广播 SSE 事件
 *   - 长轮询 wait_next_help_request：把最早的 pending 认领为 processing 并返回
 *   - 与定时轮询通道（list_pending_help_requests）共存，不抢占未认领请求
 */
export class AiRequestCenter {
  private readonly waiters = new Set<Waiter>();
  private readonly dbHandle: DbHandle;
  private readonly events: EventBus;
  private closed = false;

  constructor(dbHandle: DbHandle, events: EventBus) {
    this.dbHandle = dbHandle;
    this.events = events;
  }

  create(rawInput: unknown): AiRequestRecord {
    const db = this.dbHandle.get();
    const record = createRequest(db, rawInput);
    this.events.broadcast('ai-request:created', { request: record });
    this.notifyWaiters();
    return record;
  }

  list(rawFilter?: unknown): AiRequestListItem[] {
    return listRequests(this.dbHandle.get(), rawFilter);
  }

  get(rawId: unknown): AiRequestRecord {
    return getRequest(this.dbHandle.get(), rawId);
  }

  cancel(rawId: unknown): AiRequestRecord {
    const record = cancelRequest(this.dbHandle.get(), rawId);
    this.events.broadcast('ai-request:updated', { request: record, cancelled: true });
    return record;
  }

  appendNote(rawInput: unknown): AiRequestRecord {
    const record = appendRequestNote(this.dbHandle.get(), rawInput);
    this.events.broadcast('ai-request:updated', { request: record, note_appended: true });
    return record;
  }

  submitReply(rawInput: unknown): SubmitReplyResult {
    const result = submitHelpReply(this.dbHandle.get(), rawInput);
    this.events.broadcast('ai-request:updated', {
      request: result.request,
      attempt_log: result.attempt_log,
      applied_score_delta: result.applied_score_delta,
      score_delta: result.score_delta,
      hint_used: result.hint_used,
      rule_adjusted: result.rule_adjusted,
      mastery_score: result.mastery_score,
      attempt_count: result.attempt_count,
    });
    if (result.attempt_log) {
      this.events.broadcast('data:changed', {
        entity: 'question',
        action: 'attempt_recorded',
        id: result.question_id,
      });
    }
    return result;
  }

  detail(rawId: unknown): HelpRequestDetail {
    return getHelpRequestDetail(this.dbHandle.get(), rawId);
  }

  rich(rawId: unknown): HelpRequestRich {
    return getHelpRequestRich(this.dbHandle.get(), rawId);
  }

  private claimNextPending(): AiRequestRecord | null {
    if (this.closed) return null;
    const db = this.dbHandle.get();
    const now = nowIso();
    const claimedId = withTransaction(db, () => {
      const row = db
        .prepare("SELECT id FROM ai_requests WHERE status = 'pending' ORDER BY created_at ASC, rowid ASC LIMIT 1")
        .get() as { id: string } | undefined;
      if (!row) return null;
      const result = db
        .prepare("UPDATE ai_requests SET status = 'processing', updated_at = ? WHERE id = ? AND status = 'pending'")
        .run(now, row.id);
      return Number(result.changes) === 1 ? row.id : null;
    });
    if (!claimedId) return null;
    const record = requireRequestRecord(db, claimedId);
    this.events.broadcast('ai-request:updated', { request: record });
    return record;
  }

  /** 长轮询等待下一条 pending 求助请求（获得后即认领为 processing）；超时或取消返回 null */
  waitNext(timeoutMs: number, signal?: AbortSignal): Promise<AiRequestRecord | null> {
    if (this.closed || signal?.aborted) return Promise.resolve(null);
    const immediate = this.claimNextPending();
    if (immediate) return Promise.resolve(immediate);
    if (timeoutMs <= 0) return Promise.resolve(null);

    return new Promise<AiRequestRecord | null>((resolve) => {
      let settled = false;
      const waiter: Waiter = {
        signal,
        finish: (value) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          this.waiters.delete(waiter);
          signal?.removeEventListener('abort', onAbort);
          resolve(value);
        },
      };
      const onAbort = (): void => waiter.finish(null);
      const timer = setTimeout(() => waiter.finish(null), timeoutMs);
      this.waiters.add(waiter);
      if (signal) {
        if (signal.aborted) {
          waiter.finish(null);
          return;
        }
        signal.addEventListener('abort', onAbort, { once: true });
      }
    });
  }

  private notifyWaiters(): void {
    if (this.waiters.size === 0) return;
    for (const waiter of [...this.waiters]) {
      if (this.closed || waiter.signal?.aborted) {
        waiter.finish(null);
        continue;
      }
      const claimed = this.claimNextPending();
      if (!claimed) break;
      waiter.finish(claimed);
    }
  }

  /** 已认领但响应未能送达时，把 processing 退回 pending 供其他 AI / 下次轮询接单 */
  requeue(requestId: string): void {
    if (this.closed) return;
    try {
      const db = this.dbHandle.get();
      const result = db
        .prepare("UPDATE ai_requests SET status = 'pending', updated_at = ? WHERE id = ? AND status = 'processing'")
        .run(nowIso(), requestId);
      if (Number(result.changes) === 1) {
        this.events.broadcast('ai-request:updated', { request: requireRequestRecord(db, requestId) });
        this.notifyWaiters();
      }
    } catch {
      // 数据库已关闭等情况忽略
    }
  }

  close(): void {
    this.closed = true;
    for (const waiter of [...this.waiters]) waiter.finish(null);
  }
}
