import { randomUUID } from 'node:crypto';
import {
  SUBJECTS,
  TAG_APPROVAL_STATUSES,
  type MinorCreatedBy,
  type Subject,
  type TagApprovalStatus,
} from '../../../shared/constants.ts';
import { conflict, notFound } from '../errors.ts';
import { type Db, withTransaction } from '../db/sqlite.ts';
import {
  ensureRecord,
  invalidArgument,
  nowIso,
  parsePositiveInteger,
  readBoolean,
  readEnum,
  readString,
} from '../util/validate.ts';

export interface MinorCategoryView {
  id: number;
  major_id: number;
  name: string;
  created_by: MinorCreatedBy;
  created_at: string;
  question_count: number;
}

export interface MajorCategoryView {
  id: number;
  subject: Subject;
  book_label: string;
  name: string;
  sort_order: number;
  is_locked: number;
  minors: MinorCategoryView[];
}

export interface KnowledgeTagListing {
  subjects: Array<{ subject: Subject; majors: MajorCategoryView[] }>;
}

export interface PendingTagApprovalView {
  id: string;
  subject: Subject;
  major_id: number;
  major_name: string;
  book_label: string;
  proposed_name: string;
  reason: string | null;
  status: TagApprovalStatus;
  created_at: string;
  resolved_at: string | null;
  resolved_minor_id: number | null;
}

export type RequestMinorTagResult =
  | { created: true; pending: false; minor: MinorCategoryView; approval: PendingTagApprovalView | null }
  | { created: false; pending: true; already_pending: boolean; approval: PendingTagApprovalView };

interface MajorRow {
  id: number | bigint;
  subject: Subject;
  book_label: string;
  name: string;
  sort_order: number;
  is_locked: number;
}

interface MinorRow {
  id: number | bigint;
  major_id: number | bigint;
  name: string;
  created_by: MinorCreatedBy;
  created_at: string;
}

interface ApprovalRow {
  id: string;
  subject: Subject;
  major_id: number | bigint;
  proposed_name: string;
  reason: string | null;
  status: TagApprovalStatus;
  created_at: string;
  resolved_at: string | null;
  resolved_minor_id: number | bigint | null;
}

function isSubject(value: string): value is Subject {
  return (SUBJECTS as readonly string[]).includes(value);
}

function getMajorRow(db: Db, majorId: number): MajorRow {
  const row = db
    .prepare('SELECT id, subject, book_label, name, sort_order, is_locked FROM major_categories WHERE id = ?')
    .get(majorId) as MajorRow | undefined;
  if (!row) throw notFound(`大类不存在：${majorId}`, 'MAJOR_NOT_FOUND');
  return row;
}

function getMinorRow(db: Db, minorId: number): MinorRow {
  const row = db
    .prepare('SELECT id, major_id, name, created_by, created_at FROM minor_categories WHERE id = ?')
    .get(minorId) as MinorRow | undefined;
  if (!row) throw notFound(`细类不存在：${minorId}`, 'MINOR_TAG_NOT_FOUND');
  return row;
}

function findMinorByName(db: Db, majorId: number, name: string): MinorRow | undefined {
  return db
    .prepare('SELECT id, major_id, name, created_by, created_at FROM minor_categories WHERE major_id = ? AND name = ?')
    .get(majorId, name) as MinorRow | undefined;
}

function minorQuestionCount(db: Db, minorId: number): number {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS n
         FROM question_tags qt
         JOIN questions q ON q.id = qt.question_id
        WHERE qt.minor_id = ? AND q.deleted_at IS NULL`,
    )
    .get(minorId) as { n: number | bigint };
  return Number(row.n);
}

function toMinorView(db: Db, row: MinorRow): MinorCategoryView {
  return {
    id: Number(row.id),
    major_id: Number(row.major_id),
    name: row.name,
    created_by: row.created_by,
    created_at: row.created_at,
    question_count: minorQuestionCount(db, Number(row.id)),
  };
}

function getApprovalRow(db: Db, id: string): ApprovalRow | undefined {
  return db
    .prepare(
      `SELECT id, subject, major_id, proposed_name, reason, status, created_at, resolved_at, resolved_minor_id
         FROM pending_tag_approvals
        WHERE id = ?`,
    )
    .get(id) as ApprovalRow | undefined;
}

function toApprovalView(db: Db, row: ApprovalRow): PendingTagApprovalView {
  const major = db
    .prepare('SELECT name, book_label FROM major_categories WHERE id = ?')
    .get(Number(row.major_id)) as { name: string; book_label: string } | undefined;
  return {
    id: row.id,
    subject: row.subject,
    major_id: Number(row.major_id),
    major_name: major?.name ?? '',
    book_label: major?.book_label ?? '',
    proposed_name: row.proposed_name,
    reason: row.reason,
    status: row.status,
    created_at: row.created_at,
    resolved_at: row.resolved_at,
    resolved_minor_id: row.resolved_minor_id === null ? null : Number(row.resolved_minor_id),
  };
}

function requireApprovalView(db: Db, id: string): PendingTagApprovalView {
  const row = getApprovalRow(db, id);
  if (!row) throw notFound(`待确认申请不存在：${id}`, 'TAG_APPROVAL_NOT_FOUND');
  return toApprovalView(db, row);
}

/** 列出六科「大类 — 细类」知识体系（可带 subject 过滤）；大类只读，is_locked 恒为 1 */
export function listKnowledgeTags(db: Db, subject?: string): KnowledgeTagListing {
  let subjectFilter: Subject | undefined;
  if (subject !== undefined && subject !== '') {
    if (typeof subject !== 'string' || !isSubject(subject)) {
      throw invalidArgument(`subject 必须是以下取值之一：${SUBJECTS.join(' / ')}`);
    }
    subjectFilter = subject;
  }

  const majorRows = (
    subjectFilter
      ? db
          .prepare(
            'SELECT id, subject, book_label, name, sort_order, is_locked FROM major_categories WHERE subject = ?',
          )
          .all(subjectFilter)
      : db
          .prepare('SELECT id, subject, book_label, name, sort_order, is_locked FROM major_categories')
          .all()
  ) as unknown as MajorRow[];

  const minorRows = db
    .prepare('SELECT id, major_id, name, created_by, created_at FROM minor_categories ORDER BY id ASC')
    .all() as unknown as MinorRow[];

  const countRows = db
    .prepare(
      `SELECT m.id AS minor_id, COUNT(q.id) AS n
         FROM minor_categories m
         LEFT JOIN question_tags qt ON qt.minor_id = m.id
         LEFT JOIN questions q ON q.id = qt.question_id AND q.deleted_at IS NULL
        GROUP BY m.id`,
    )
    .all() as Array<{ minor_id: number | bigint; n: number | bigint }>;
  const counts = new Map(countRows.map((row) => [Number(row.minor_id), Number(row.n)]));

  const minorsByMajor = new Map<number, MinorCategoryView[]>();
  for (const row of minorRows) {
    const majorId = Number(row.major_id);
    const list = minorsByMajor.get(majorId) ?? [];
    list.push({
      id: Number(row.id),
      major_id: majorId,
      name: row.name,
      created_by: row.created_by,
      created_at: row.created_at,
      question_count: counts.get(Number(row.id)) ?? 0,
    });
    minorsByMajor.set(majorId, list);
  }

  const subjectRank = new Map(SUBJECTS.map((item, index) => [item, index]));
  majorRows.sort((a, b) => {
    const rankDiff = (subjectRank.get(a.subject) ?? 99) - (subjectRank.get(b.subject) ?? 99);
    if (rankDiff !== 0) return rankDiff;
    if (a.sort_order !== b.sort_order) return a.sort_order - b.sort_order;
    return Number(a.id) - Number(b.id);
  });

  const subjects: Array<{ subject: Subject; majors: MajorCategoryView[] }> = [];
  for (const row of majorRows) {
    let bucket = subjects.find((item) => item.subject === row.subject);
    if (!bucket) {
      bucket = { subject: row.subject, majors: [] };
      subjects.push(bucket);
    }
    bucket.majors.push({
      id: Number(row.id),
      subject: row.subject,
      book_label: row.book_label,
      name: row.name,
      sort_order: row.sort_order,
      is_locked: Number(row.is_locked),
      minors: minorsByMajor.get(Number(row.id)) ?? [],
    });
  }
  subjects.sort((a, b) => (subjectRank.get(a.subject) ?? 99) - (subjectRank.get(b.subject) ?? 99));
  return { subjects };
}

function insertMinorRow(db: Db, majorId: number, name: string, createdBy: MinorCreatedBy): MinorCategoryView {
  const createdAt = nowIso();
  const result = db
    .prepare('INSERT INTO minor_categories (major_id, name, created_by, created_at) VALUES (?, ?, ?, ?)')
    .run(majorId, name, createdBy, createdAt);
  const minorId = Number(result.lastInsertRowid);
  const row = getMinorRow(db, minorId);
  return toMinorView(db, row);
}

function insertPendingApproval(
  db: Db,
  major: MajorRow,
  proposedName: string,
  reason: string | null,
): PendingTagApprovalView {
  const id = randomUUID();
  const createdAt = nowIso();
  db.prepare(
    `INSERT INTO pending_tag_approvals (id, subject, major_id, proposed_name, reason, status, created_at)
     VALUES (?, ?, ?, ?, ?, 'pending', ?)`,
  ).run(id, major.subject, Number(major.id), proposedName, reason, createdAt);
  return requireApprovalView(db, id);
}

/**
 * 受控新建细类。
 * 仅当 approved_by_user === true 时直接建表项；否则写入 pending_tag_approvals 待前端确认。
 */
export function requestMinorTag(
  db: Db,
  rawInput: unknown,
  options: { createdBy?: 'user' | 'ai_approved' } = {},
): RequestMinorTagResult {
  const input = ensureRecord(rawInput);
  const majorId = parsePositiveInteger(input.major_id, 'major_id');
  const name = readString(input, 'name', { required: true, allowEmpty: false, maxLength: 80, trim: true })!;
  const approvedByUser = readBoolean(input, 'approved_by_user') === true;
  const createdBy = options.createdBy ?? 'user';

  const major = getMajorRow(db, majorId);
  const existing = findMinorByName(db, majorId, name);
  if (existing) {
    throw conflict('该大类下已存在同名细类，请直接使用已有细类', 'MINOR_TAG_EXISTS', {
      major_id: majorId,
      minor_id: Number(existing.id),
      name,
    });
  }

  const pendingRow = db
    .prepare(
      `SELECT id, subject, major_id, proposed_name, reason, status, created_at, resolved_at, resolved_minor_id
         FROM pending_tag_approvals
        WHERE major_id = ? AND proposed_name = ? AND status = 'pending'`,
    )
    .get(majorId, name) as ApprovalRow | undefined;

  if (!approvedByUser) {
    if (pendingRow) {
      return {
        created: false,
        pending: true,
        already_pending: true,
        approval: toApprovalView(db, pendingRow),
      };
    }
    const approval = insertPendingApproval(db, major, name, null);
    return { created: false, pending: true, already_pending: false, approval };
  }

  return withTransaction(db, () => {
    const minor = insertMinorRow(db, majorId, name, createdBy);
    let approval: PendingTagApprovalView | null = null;
    if (pendingRow) {
      db.prepare(
        `UPDATE pending_tag_approvals
            SET status = 'approved', resolved_at = ?, resolved_minor_id = ?
          WHERE id = ?`,
      ).run(nowIso(), minor.id, pendingRow.id);
      approval = requireApprovalView(db, pendingRow.id);
    }
    return { created: true, pending: false, minor, approval };
  });
}

/** AI / MCP 申请新建细类：进入 pending 队列等待用户在前端确认 */
export function proposeNewMinorTag(db: Db, rawInput: unknown): { approval: PendingTagApprovalView; already_pending: boolean } {
  const input = ensureRecord(rawInput);
  const subject = readEnum(input, 'subject', SUBJECTS, { required: true })! as Subject;
  const majorId = parsePositiveInteger(input.major_id, 'major_id');
  const proposedName = readString(input, 'proposed_name', {
    required: true,
    allowEmpty: false,
    maxLength: 80,
    trim: true,
  })!;
  const reason = readString(input, 'reason', {
    required: true,
    allowEmpty: false,
    maxLength: 500,
    trim: true,
  })!;

  const major = getMajorRow(db, majorId);
  if (major.subject !== subject) {
    throw invalidArgument('major_id 与 subject 不匹配', {
      major_id: majorId,
      subject,
      actual_subject: major.subject,
    });
  }

  const existing = findMinorByName(db, majorId, proposedName);
  if (existing) {
    throw conflict('该大类下已存在同名细类，请直接使用已有细类，无需申请新建', 'MINOR_TAG_EXISTS', {
      major_id: majorId,
      minor_id: Number(existing.id),
      name: proposedName,
    });
  }

  const pendingRow = db
    .prepare(
      `SELECT id, subject, major_id, proposed_name, reason, status, created_at, resolved_at, resolved_minor_id
         FROM pending_tag_approvals
        WHERE major_id = ? AND proposed_name = ? AND status = 'pending'`,
    )
    .get(majorId, proposedName) as ApprovalRow | undefined;
  if (pendingRow) {
    return { approval: toApprovalView(db, pendingRow), already_pending: true };
  }

  const approval = insertPendingApproval(db, major, proposedName, reason);
  return { approval, already_pending: false };
}

export function listPendingTagApprovals(db: Db, statusRaw?: unknown): PendingTagApprovalView[] {
  let status: TagApprovalStatus | 'all' = 'pending';
  if (statusRaw !== undefined && statusRaw !== null && statusRaw !== '') {
    if (typeof statusRaw !== 'string') throw invalidArgument('status 必须是字符串');
    if (statusRaw === 'all') {
      status = 'all';
    } else if ((TAG_APPROVAL_STATUSES as readonly string[]).includes(statusRaw)) {
      status = statusRaw as TagApprovalStatus;
    } else {
      throw invalidArgument(`status 必须是 ${TAG_APPROVAL_STATUSES.join(' / ')} 或 all`);
    }
  }
  const rows = (
    status === 'all'
      ? db
          .prepare(
            `SELECT id, subject, major_id, proposed_name, reason, status, created_at, resolved_at, resolved_minor_id
               FROM pending_tag_approvals
              ORDER BY created_at ASC, id ASC`,
          )
          .all()
      : db
          .prepare(
            `SELECT id, subject, major_id, proposed_name, reason, status, created_at, resolved_at, resolved_minor_id
               FROM pending_tag_approvals
              WHERE status = ?
              ORDER BY created_at ASC, id ASC`,
          )
          .all(status)
  ) as unknown as ApprovalRow[];
  return rows.map((row) => toApprovalView(db, row));
}

export function approvePendingTag(db: Db, idRaw: string): {
  approval: PendingTagApprovalView;
  minor: MinorCategoryView;
  created_minor: boolean;
} {
  const id = readString({ id: idRaw }, 'id', { required: true, allowEmpty: false, trim: true })!;
  const row = getApprovalRow(db, id);
  if (!row) throw notFound(`待确认申请不存在：${id}`, 'TAG_APPROVAL_NOT_FOUND');
  if (row.status !== 'pending') {
    throw conflict(`该申请已处理（当前状态：${row.status}）`, 'TAG_APPROVAL_ALREADY_RESOLVED', {
      status: row.status,
    });
  }

  const majorId = Number(row.major_id);
  getMajorRow(db, majorId);

  return withTransaction(db, () => {
    let minorRow = findMinorByName(db, majorId, row.proposed_name);
    let createdMinor = false;
    if (!minorRow) {
      insertMinorRow(db, majorId, row.proposed_name, 'ai_approved');
      minorRow = findMinorByName(db, majorId, row.proposed_name)!;
      createdMinor = true;
    }
    db.prepare(
      `UPDATE pending_tag_approvals
          SET status = 'approved', resolved_at = ?, resolved_minor_id = ?
        WHERE id = ?`,
    ).run(nowIso(), Number(minorRow.id), id);
    return {
      approval: requireApprovalView(db, id),
      minor: toMinorView(db, minorRow),
      created_minor: createdMinor,
    };
  });
}

export function rejectPendingTag(db: Db, idRaw: string): PendingTagApprovalView {
  const id = readString({ id: idRaw }, 'id', { required: true, allowEmpty: false, trim: true })!;
  const row = getApprovalRow(db, id);
  if (!row) throw notFound(`待确认申请不存在：${id}`, 'TAG_APPROVAL_NOT_FOUND');
  if (row.status !== 'pending') {
    throw conflict(`该申请已处理（当前状态：${row.status}）`, 'TAG_APPROVAL_ALREADY_RESOLVED', {
      status: row.status,
    });
  }
  db.prepare("UPDATE pending_tag_approvals SET status = 'rejected', resolved_at = ? WHERE id = ?").run(nowIso(), id);
  return requireApprovalView(db, id);
}

export function renameMinorTag(db: Db, minorIdRaw: unknown, nameRaw: unknown): MinorCategoryView {
  const minorId = parsePositiveInteger(minorIdRaw, 'minor_id');
  const name = readString({ name: nameRaw }, 'name', {
    required: true,
    allowEmpty: false,
    maxLength: 80,
    trim: true,
  })!;
  const row = getMinorRow(db, minorId);
  const majorId = Number(row.major_id);
  const existing = findMinorByName(db, majorId, name);
  if (existing && Number(existing.id) !== minorId) {
    throw conflict('同大类下已存在同名细类，请改用合并功能', 'MINOR_TAG_EXISTS', {
      major_id: majorId,
      minor_id: Number(existing.id),
      name,
    });
  }
  db.prepare('UPDATE minor_categories SET name = ? WHERE id = ?').run(name, minorId);
  return toMinorView(db, getMinorRow(db, minorId));
}

export function mergeMinorTags(
  db: Db,
  sourceIdRaw: unknown,
  targetIdRaw: unknown,
): {
  source_id: number;
  target_id: number;
  merged_links: number;
  removed_source_links: number;
  target: MinorCategoryView;
} {
  const sourceId = parsePositiveInteger(sourceIdRaw, 'source_id');
  const targetId = parsePositiveInteger(targetIdRaw, 'target_id');
  if (sourceId === targetId) throw invalidArgument('source_id 与 target_id 不能相同');

  const source = getMinorRow(db, sourceId);
  const target = getMinorRow(db, targetId);
  if (Number(source.major_id) !== Number(target.major_id)) {
    throw invalidArgument('只能在同一大类内合并细类', {
      source_major_id: Number(source.major_id),
      target_major_id: Number(target.major_id),
    });
  }

  return withTransaction(db, () => {
    const insertResult = db
      .prepare(
        `INSERT OR IGNORE INTO question_tags (question_id, minor_id)
         SELECT question_id, ?
           FROM question_tags
          WHERE minor_id = ?`,
      )
      .run(targetId, sourceId);
    const deleteResult = db.prepare('DELETE FROM question_tags WHERE minor_id = ?').run(sourceId);
    db.prepare('UPDATE pending_tag_approvals SET resolved_minor_id = ? WHERE resolved_minor_id = ?').run(
      targetId,
      sourceId,
    );
    db.prepare('DELETE FROM minor_categories WHERE id = ?').run(sourceId);
    return {
      source_id: sourceId,
      target_id: targetId,
      merged_links: Number(insertResult.changes),
      removed_source_links: Number(deleteResult.changes),
      target: toMinorView(db, getMinorRow(db, targetId)),
    };
  });
}

export function deleteMinorTag(db: Db, minorIdRaw: unknown): { deleted: true; minor_id: number } {
  const minorId = parsePositiveInteger(minorIdRaw, 'minor_id');
  getMinorRow(db, minorId);
  const count = minorQuestionCount(db, minorId);
  if (count > 0) {
    throw conflict('该细类仍被题目引用，请先合并到其它细类或移除题目标签', 'MINOR_TAG_IN_USE', {
      minor_id: minorId,
      question_count: count,
    });
  }
  db.prepare('DELETE FROM minor_categories WHERE id = ?').run(minorId);
  return { deleted: true, minor_id: minorId };
}
