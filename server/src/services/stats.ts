import { SUBJECTS, type Subject } from '../../../shared/constants.ts';
import type { Db } from '../db/sqlite.ts';
import { ensureRecord, invalidArgument } from '../util/validate.ts';

export const LOW_MASTERY_THRESHOLD = 1.5;

function num(value: number | bigint | null | undefined): number {
  return value === null || value === undefined ? 0 : Number(value);
}

function round2(value: number | bigint | null | undefined): number {
  return Math.round(num(value) * 100) / 100;
}

/**
 * 薄弱点统计：按科目 / 大类 / 细类 / 错因 / 掌握度聚合（仅统计未删除题目）。
 * subject 可选，用于收窄统计范围。
 */
export function getStats(db: Db, rawInput?: unknown) {
  let subject: Subject | undefined;
  if (rawInput !== undefined && rawInput !== null) {
    const input = ensureRecord(rawInput);
    if (input.subject !== undefined && input.subject !== null && input.subject !== '') {
      if (typeof input.subject !== 'string' || !(SUBJECTS as readonly string[]).includes(input.subject)) {
        throw invalidArgument(`subject 必须是以下取值之一：${SUBJECTS.join(' / ')}`);
      }
      subject = input.subject as Subject;
    }
  }
  return computeStats(db, subject);
}

export function computeStats(db: Db, subject?: Subject) {
  const subjectWhere = subject ? ' AND q.subject = ?' : '';
  const subjectParams = subject ? [subject] : [];
  const threshold = LOW_MASTERY_THRESHOLD;

  const overallRow = db
    .prepare(
      `SELECT COUNT(*) AS total_questions,
              COALESCE(AVG(q.mastery_score), 0) AS avg_mastery,
              COALESCE(SUM(q.attempt_count), 0) AS total_attempts,
              COALESCE(SUM(CASE WHEN q.mastery_score <= 0 THEN 1 ELSE 0 END), 0) AS zero_mastery_count,
              COALESCE(SUM(CASE WHEN q.mastery_score < ? THEN 1 ELSE 0 END), 0) AS low_mastery_count
         FROM questions q
        WHERE q.deleted_at IS NULL${subjectWhere}`,
    )
    .get(threshold, ...subjectParams) as {
    total_questions: number | bigint;
    avg_mastery: number;
    total_attempts: number | bigint;
    zero_mastery_count: number | bigint;
    low_mastery_count: number | bigint;
  };

  const deletedRow = db
    .prepare(`SELECT COUNT(*) AS n FROM questions q WHERE q.deleted_at IS NOT NULL${subjectWhere}`)
    .get(...subjectParams) as { n: number | bigint };

  const attemptLogsRow = db
    .prepare(
      `SELECT COUNT(*) AS n
         FROM attempt_logs al
         JOIN questions q ON q.id = al.question_id
        WHERE q.deleted_at IS NULL${subjectWhere}`,
    )
    .get(...subjectParams) as { n: number | bigint };

  const subjectRows = db
    .prepare(
      `SELECT subject,
              COUNT(*) AS question_count,
              COALESCE(AVG(mastery_score), 0) AS avg_mastery,
              COALESCE(SUM(CASE WHEN mastery_score < ? THEN 1 ELSE 0 END), 0) AS low_mastery_count
         FROM questions
        WHERE deleted_at IS NULL
        GROUP BY subject`,
    )
    .all(threshold) as Array<{
    subject: Subject;
    question_count: number | bigint;
    avg_mastery: number;
    low_mastery_count: number | bigint;
  }>;
  const subjectMap = new Map(subjectRows.map((row) => [row.subject, row]));
  const bySubject = (subject ? [subject] : [...SUBJECTS]).map((name) => {
    const row = subjectMap.get(name);
    return {
      subject: name,
      question_count: row ? num(row.question_count) : 0,
      avg_mastery: row ? round2(row.avg_mastery) : 0,
      low_mastery_count: row ? num(row.low_mastery_count) : 0,
    };
  });

  const errorRows = db
    .prepare(
      `SELECT q.error_type AS error_type, COUNT(*) AS count
         FROM questions q
        WHERE q.deleted_at IS NULL${subjectWhere}
        GROUP BY q.error_type
        ORDER BY count DESC, q.error_type ASC`,
    )
    .all(...subjectParams) as Array<{ error_type: string | null; count: number | bigint }>;
  const byErrorType = errorRows.map((row) => ({ error_type: row.error_type, count: num(row.count) }));

  const masteryRows = db
    .prepare(
      `SELECT q.mastery_score AS mastery_score, COUNT(*) AS count
         FROM questions q
        WHERE q.deleted_at IS NULL${subjectWhere}
        GROUP BY q.mastery_score
        ORDER BY q.mastery_score ASC`,
    )
    .all(...subjectParams) as Array<{ mastery_score: number | bigint; count: number | bigint }>;
  const byMastery = masteryRows.map((row) => ({ mastery_score: num(row.mastery_score), count: num(row.count) }));

  const majorRows = db
    .prepare(
      `SELECT c.id AS major_id,
              c.subject AS subject,
              c.name AS major_name,
              c.book_label AS book_label,
              COUNT(q.id) AS question_count,
              COALESCE(AVG(q.mastery_score), 0) AS avg_mastery,
              COALESCE(SUM(CASE WHEN q.mastery_score < ? THEN 1 ELSE 0 END), 0) AS low_mastery_count
         FROM (
                SELECT DISTINCT qt.question_id AS question_id, m.major_id AS major_id
                  FROM question_tags qt
                  JOIN minor_categories m ON m.id = qt.minor_id
              ) t
         JOIN major_categories c ON c.id = t.major_id
         JOIN questions q ON q.id = t.question_id AND q.deleted_at IS NULL
        WHERE 1 = 1${subject ? ' AND c.subject = ?' : ''}
        GROUP BY c.id
        ORDER BY avg_mastery ASC, question_count DESC, c.id ASC`,
    )
    .all(threshold, ...subjectParams) as Array<{
    major_id: number | bigint;
    subject: Subject;
    major_name: string;
    book_label: string;
    question_count: number | bigint;
    avg_mastery: number;
    low_mastery_count: number | bigint;
  }>;
  const byMajor = majorRows.map((row) => ({
    major_id: num(row.major_id),
    subject: row.subject,
    major_name: row.major_name,
    book_label: row.book_label,
    question_count: num(row.question_count),
    avg_mastery: round2(row.avg_mastery),
    low_mastery_count: num(row.low_mastery_count),
  }));

  const minorRows = db
    .prepare(
      `SELECT m.id AS minor_id,
              m.name AS minor_name,
              c.id AS major_id,
              c.name AS major_name,
              c.subject AS subject,
              c.book_label AS book_label,
              COUNT(q.id) AS question_count,
              COALESCE(AVG(q.mastery_score), 0) AS avg_mastery,
              COALESCE(SUM(CASE WHEN q.mastery_score < ? THEN 1 ELSE 0 END), 0) AS low_mastery_count
         FROM (
                SELECT DISTINCT qt.question_id AS question_id, qt.minor_id AS minor_id
                  FROM question_tags qt
              ) t
         JOIN minor_categories m ON m.id = t.minor_id
         JOIN major_categories c ON c.id = m.major_id
         JOIN questions q ON q.id = t.question_id AND q.deleted_at IS NULL
        WHERE 1 = 1${subject ? ' AND c.subject = ?' : ''}
        GROUP BY m.id
        ORDER BY avg_mastery ASC, question_count DESC, m.id ASC`,
    )
    .all(threshold, ...subjectParams) as Array<{
    minor_id: number | bigint;
    minor_name: string;
    major_id: number | bigint;
    major_name: string;
    subject: Subject;
    book_label: string;
    question_count: number | bigint;
    avg_mastery: number;
    low_mastery_count: number | bigint;
  }>;
  const byMinor = minorRows.map((row) => ({
    minor_id: num(row.minor_id),
    minor_name: row.minor_name,
    major_id: num(row.major_id),
    major_name: row.major_name,
    subject: row.subject,
    book_label: row.book_label,
    question_count: num(row.question_count),
    avg_mastery: round2(row.avg_mastery),
    low_mastery_count: num(row.low_mastery_count),
  }));

  return {
    scope: { subject: subject ?? null },
    threshold: { low_mastery_below: threshold },
    overall: {
      total_questions: num(overallRow.total_questions),
      deleted_questions: num(deletedRow.n),
      avg_mastery: round2(overallRow.avg_mastery),
      total_attempts: num(overallRow.total_attempts),
      total_attempt_logs: num(attemptLogsRow.n),
      zero_mastery_count: num(overallRow.zero_mastery_count),
      low_mastery_count: num(overallRow.low_mastery_count),
    },
    by_subject: bySubject,
    by_error_type: byErrorType,
    by_mastery: byMastery,
    by_major: byMajor,
    by_minor: byMinor,
  };
}
