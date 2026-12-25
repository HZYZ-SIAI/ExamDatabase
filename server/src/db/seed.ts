import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { SUBJECTS } from '../../../shared/constants.ts';
import { DB_FILENAME, resolveDataDir } from '../paths.ts';
import { SEED_KNOWLEDGE, SEED_VERSION } from './seed-data.ts';

export interface SeedResult {
  skipped: boolean;
  seedVersion: number;
  majorsInserted: number;
  minorsInserted: number;
  totalMajors: number;
  totalMinors: number;
}

function countRows(db: DatabaseSync, sql: string): number {
  const row = db.prepare(sql).get() as { n: number | bigint };
  return Number(row.n);
}

function buildResult(db: DatabaseSync, skipped: boolean, majorsInserted: number, minorsInserted: number): SeedResult {
  return {
    skipped,
    seedVersion: SEED_VERSION,
    majorsInserted,
    minorsInserted,
    totalMajors: countRows(db, 'SELECT COUNT(*) AS n FROM major_categories'),
    totalMinors: countRows(db, 'SELECT COUNT(*) AS n FROM minor_categories'),
  };
}

/**
 * 幂等写入六科 105 个大类与初始细类。
 *
 * 种子事务期间把 app_meta.seed_mode 临时置为 '1'（仅放行 major_categories 的 INSERT），
 * 事务提交前复位为 '0'；UPDATE / DELETE 触发器不受开关影响，永远禁止。
 * 调用方需保证已执行 schema.sql，且连接启用了 PRAGMA foreign_keys = ON。
 */
export function seedKnowledge(db: DatabaseSync): SeedResult {
  const versionRow = db.prepare("SELECT value FROM app_meta WHERE key = 'seed_version'").get() as
    | { value: string }
    | undefined;
  if (versionRow && Number(versionRow.value) >= SEED_VERSION) {
    return buildResult(db, true, 0, 0);
  }

  const findMajor = db.prepare('SELECT id FROM major_categories WHERE subject = ? AND name = ?');
  const insertMajor = db.prepare(
    `INSERT INTO major_categories (subject, book_label, name, sort_order, is_locked)
     VALUES (?, ?, ?, ?, 1)
     ON CONFLICT (subject, name) DO NOTHING`,
  );
  const insertMinor = db.prepare(
    `INSERT INTO minor_categories (major_id, name, created_by)
     VALUES (?, ?, 'seed')
     ON CONFLICT (major_id, name) DO NOTHING`,
  );
  const setMeta = db.prepare(
    `INSERT INTO app_meta (key, value) VALUES (?, ?)
     ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
  );

  let majorsInserted = 0;
  let minorsInserted = 0;

  db.exec('BEGIN IMMEDIATE');
  try {
    setMeta.run('seed_mode', '1');

    for (const subject of SUBJECTS) {
      let sortOrder = 0;
      for (const major of SEED_KNOWLEDGE[subject]) {
        sortOrder += 1;
        const majorResult = insertMajor.run(subject, major.bookLabel, major.name, sortOrder);
        majorsInserted += Number(majorResult.changes);

        const row = findMajor.get(subject, major.name) as { id: number | bigint } | undefined;
        if (!row) {
          throw new Error(`Seed failed: major category not found after insert (${subject} / ${major.name})`);
        }
        const majorId = Number(row.id);

        for (const minorName of major.minors) {
          const minorResult = insertMinor.run(majorId, minorName);
          minorsInserted += Number(minorResult.changes);
        }
      }
    }

    setMeta.run('seed_version', String(SEED_VERSION));
    setMeta.run('seed_mode', '0');
    db.exec('COMMIT');
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // 事务已被 SQLite 自动回滚时忽略
    }
    throw error;
  }

  return buildResult(db, false, majorsInserted, minorsInserted);
}

function ensureBaselineSchema(db: DatabaseSync): void {
  const existing = db
    .prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = 'assets'")
    .get();
  if (existing) return;
  const schemaSql = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
  db.exec(schemaSql);
}

function parseDataDir(argv: string[]): string {
  const flagIndex = argv.indexOf('--data-dir');
  if (flagIndex === -1) return resolveDataDir();
  const value = argv[flagIndex + 1];
  if (!value) throw new Error('--data-dir requires a path argument');
  return path.resolve(value);
}

function runCli(): void {
  const dataDir = parseDataDir(process.argv.slice(2));
  mkdirSync(dataDir, { recursive: true });

  const dbPath = path.join(dataDir, DB_FILENAME);
  const db = new DatabaseSync(dbPath);
  try {
    db.exec('PRAGMA journal_mode = DELETE;');
    db.exec('PRAGMA foreign_keys = ON;');
    ensureBaselineSchema(db);

    const result = seedKnowledge(db);
    if (result.skipped) {
      console.log(`[seed] 种子版本 v${result.seedVersion} 已就绪，跳过写入。`);
    } else {
      console.log(
        `[seed] 完成：新增大类 ${result.majorsInserted}，新增细类 ${result.minorsInserted}（种子版本 v${result.seedVersion}）。`,
      );
    }
    console.log(`[seed] 数据库：${dbPath}`);
    console.log(`[seed] 当前合计：大类 ${result.totalMajors}，细类 ${result.totalMinors}`);
  } finally {
    db.close();
  }
}

function isMainModule(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  return pathToFileURL(path.resolve(entry)).href === import.meta.url;
}

if (isMainModule()) {
  try {
    runCli();
  } catch (error) {
    console.error(`[seed] 失败：${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
