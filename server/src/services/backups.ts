import { randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { AppError, badRequest, describeError, notFound } from '../errors.ts';
import { initializeDatabase } from '../db/migrate.ts';
import { openMistakeDatabase, resolveDatabaseCtor, type Db } from '../db/sqlite.ts';
import type { AppRuntime } from '../runtime.ts';

export interface BackupInfo {
  filename: string;
  size_bytes: number;
  created_at: string;
}

const BACKUP_FILENAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*\.db$/;

function timestampStamp(date: Date = new Date()): string {
  return date
    .toISOString()
    .replace(/[-:]/g, '')
    .replace('T', '-')
    .replace('Z', '')
    .replace('.', '-');
}

export function assertBackupFilename(filename: string): string {
  if (typeof filename !== 'string' || !BACKUP_FILENAME_RE.test(filename)) {
    throw badRequest('备份文件名不合法（只允许字母、数字、点、下划线与连字符，且以 .db 结尾）', 'INVALID_BACKUP_FILENAME');
  }
  return filename;
}

function vacuumInto(db: Db, targetPath: string): void {
  db.prepare('VACUUM INTO ?').run(targetPath);
}

function backupInfoFromStat(filename: string, targetPath: string): BackupInfo {
  const stat = statSync(targetPath);
  return { filename, size_bytes: stat.size, created_at: stat.mtime.toISOString() };
}

/** 生成一个新的热备份文件（不做保留策略清理），返回备份元信息 */
function writeBackupFile(db: Db, backupsDir: string, prefix: string): BackupInfo {
  mkdirSync(backupsDir, { recursive: true });
  const stamp = timestampStamp();
  let filename = `${prefix}-${stamp}.db`;
  let targetPath = path.join(backupsDir, filename);
  let attempts = 0;
  while (existsSync(targetPath)) {
    attempts += 1;
    filename = `${prefix}-${stamp}-${randomBytes(2).toString('hex')}.db`;
    targetPath = path.join(backupsDir, filename);
    if (attempts > 20) throw new Error('无法生成唯一的备份文件名');
  }
  vacuumInto(db, targetPath);
  return backupInfoFromStat(filename, targetPath);
}

/** 列出 data/backups/ 下全部快照（按创建时间倒序，最新在前） */
export function listBackups(backupsDir: string): BackupInfo[] {
  if (!existsSync(backupsDir)) return [];
  const files = readdirSync(backupsDir, { withFileTypes: true }).filter(
    (entry) => entry.isFile() && BACKUP_FILENAME_RE.test(entry.name),
  );
  const items = files.map((entry) => {
    const fullPath = path.join(backupsDir, entry.name);
    const stat = statSync(fullPath);
    return { filename: entry.name, size_bytes: stat.size, created_at: stat.mtime.toISOString(), mtimeMs: stat.mtimeMs };
  });
  items.sort((a, b) => b.mtimeMs - a.mtimeMs || b.filename.localeCompare(a.filename));
  return items.map((item) => ({ filename: item.filename, size_bytes: item.size_bytes, created_at: item.created_at }));
}

/** 按 retention 保留最新的 N 份备份，返回被清理的文件名列表 */
export function pruneBackups(backupsDir: string, retention: number): string[] {
  const keep = Math.max(1, Math.trunc(retention));
  const all = listBackups(backupsDir);
  const removed: string[] = [];
  for (const item of all.slice(keep)) {
    try {
      rmSync(path.join(backupsDir, item.filename), { force: true });
      removed.push(item.filename);
    } catch {
      // 忽略单个文件清理失败
    }
  }
  return removed;
}

/** VACUUM INTO 热备份 + 应用保留策略 */
export function createBackup(db: Db, backupsDir: string, retention: number): BackupInfo {
  const info = writeBackupFile(db, backupsDir, 'mistakes');
  pruneBackups(backupsDir, retention);
  return info;
}

/** 校验备份文件是完整、可用的 MistakeBook SQLite 数据库 */
export function validateBackupDatabase(filePath: string): void {
  let db: Db | null = null;
  try {
    const { ctor } = resolveDatabaseCtor();
    db = new ctor(filePath);
    const integrityRow = db.prepare('PRAGMA integrity_check').get() as Record<string, unknown> | undefined;
    const integrityValue = integrityRow ? Object.values(integrityRow)[0] : undefined;
    if (integrityValue !== 'ok') {
      throw new Error(`integrity_check 未通过：${String(integrityValue)}`);
    }
    const names = new Set(
      (db.prepare('SELECT name FROM sqlite_master').all() as Array<{ name: string }>).map((row) => row.name),
    );
    const required = [
      'assets',
      'app_meta',
      'major_categories',
      'minor_categories',
      'questions',
      'questions_fts',
      'attempt_logs',
      'ai_requests',
      'pending_tag_approvals',
      'question_tags',
    ];
    const missing = required.filter((name) => !names.has(name));
    if (missing.length > 0) throw new Error(`缺少必要的数据表：${missing.join(', ')}`);
    const majorCount = Number(
      (db.prepare('SELECT COUNT(*) AS n FROM major_categories').get() as { n: number | bigint }).n,
    );
    if (majorCount === 0) throw new Error('major_categories 为空，不是有效的 MistakeBook 备份');
  } catch (error) {
    throw badRequest(`备份文件无效：${describeError(error)}`, 'INVALID_BACKUP');
  } finally {
    try {
      db?.close();
    } catch {
      // 忽略
    }
  }
}

export function backupFilePath(backupsDir: string, filenameRaw: string): string {
  const filename = assertBackupFilename(filenameRaw);
  const fullPath = path.resolve(backupsDir, filename);
  if (path.dirname(fullPath) !== path.resolve(backupsDir)) {
    throw badRequest('备份文件名不合法', 'INVALID_BACKUP_FILENAME');
  }
  return fullPath;
}

export interface RestoreResult {
  restored: string;
  safety_backup: string;
  backups: BackupInfo[];
}

/**
 * 从备份快照恢复：
 *   1. 校验备份文件
 *   2. 先用 VACUUM INTO 对当前库做一份 pre-restore 安全备份
 *   3. 关闭数据库连接 → 原子替换数据文件 → 重新打开并执行 schema 升级/幂等种子
 *   4. 任意一步失败则用安全备份自动回滚
 * 运行期通过 DbHandle 替换连接，HTTP / MCP 服务无需重启。
 */
export function restoreBackup(runtime: AppRuntime, filenameRaw: string): RestoreResult {
  const backupsDir = runtime.config.backupsDir;
  const filename = assertBackupFilename(filenameRaw);
  const backupPath = backupFilePath(backupsDir, filename);
  if (!existsSync(backupPath)) {
    throw notFound(`备份快照不存在：${filename}`, 'BACKUP_NOT_FOUND');
  }
  validateBackupDatabase(backupPath);

  const currentDb = runtime.dbHandle.get();
  const safety = writeBackupFile(currentDb, backupsDir, 'pre-restore');
  const safetyPath = path.join(backupsDir, safety.filename);
  const dbPath = runtime.dbHandle.dbPath;
  const tmpPath = `${dbPath}.restoring`;

  runtime.dbHandle.close();

  try {
    copyFileSync(backupPath, tmpPath);
    rmSync(dbPath, { force: true });
    renameSync(tmpPath, dbPath);
    const nextDb = openMistakeDatabase(dbPath);
    try {
      initializeDatabase(nextDb);
    } catch (error) {
      try {
        nextDb.close();
      } catch {
        // 忽略
      }
      throw error;
    }
    runtime.dbHandle.replace(nextDb);
  } catch (error) {
    let rollbackError: unknown = null;
    try {
      rmSync(tmpPath, { force: true });
      copyFileSync(safetyPath, tmpPath);
      rmSync(dbPath, { force: true });
      renameSync(tmpPath, dbPath);
      const rollbackDb = openMistakeDatabase(dbPath);
      initializeDatabase(rollbackDb);
      runtime.dbHandle.replace(rollbackDb);
    } catch (rollbackFailure) {
      rollbackError = rollbackFailure;
    }
    const suffix = rollbackError
      ? `；自动回滚也失败：${describeError(rollbackError)}`
      : '；已自动回滚到恢复前状态';
    throw new AppError(500, 'RESTORE_FAILED', `恢复备份失败：${describeError(error)}${suffix}`);
  }

  pruneBackups(backupsDir, runtime.config.backupRetention);
  const backups = listBackups(backupsDir);
  runtime.events.broadcast('system:restored', {
    restored: filename,
    safety_backup: safety.filename,
    backups,
  });
  runtime.events.broadcast('data:changed', { entity: 'database', action: 'restored' });
  return { restored: filename, safety_backup: safety.filename, backups };
}
