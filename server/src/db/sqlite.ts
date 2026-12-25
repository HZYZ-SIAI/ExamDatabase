import * as sqliteModule from 'node:sqlite';
import type { DatabaseSync } from 'node:sqlite';

export type Db = DatabaseSync;

type DatabaseCtor = new (path: string) => Db;

/**
 * 兼容 Node 版本差异：
 *   - Node 22.16+ / 24 LTS：node:sqlite 导出 DatabaseSync
 *   - Node 26.11+：DatabaseSync 重命名为 Database（保留 DEP0210 别名）
 */
export function resolveDatabaseCtor(): { ctor: DatabaseCtor; exportName: 'Database' | 'DatabaseSync' } {
  const mod = sqliteModule as unknown as Record<string, unknown>;
  const candidate = mod.Database ?? mod.DatabaseSync;
  if (typeof candidate !== 'function') {
    throw new Error(
      `当前 Node.js ${process.versions.node} 的 node:sqlite 未提供 Database / DatabaseSync，` +
        '请使用锁定版本 Node.js 24.15.0（或支持 FTS5 的 22.16+ / 24 LTS+）',
    );
  }
  return {
    ctor: candidate as DatabaseCtor,
    exportName: mod.Database ? 'Database' : 'DatabaseSync',
  };
}

/** 打开 SQLite 连接并显式设置移动硬盘安全 PRAGMA（禁用 WAL、开启外键） */
export function openMistakeDatabase(dbPath: string): Db {
  const { ctor } = resolveDatabaseCtor();
  const db = new ctor(dbPath);
  db.exec('PRAGMA journal_mode = DELETE;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  return db;
}

let savepointCounter = 0;
const txDepth = new WeakMap<Db, number>();

/** 事务封装（BEGIN IMMEDIATE / COMMIT / ROLLBACK）。嵌套调用自动降级为 SAVEPOINT。 */
export function withTransaction<T>(db: Db, fn: () => T): T {
  const depth = txDepth.get(db) ?? 0;
  if (depth > 0) {
    savepointCounter += 1;
    const name = `sp_${savepointCounter}`;
    db.exec(`SAVEPOINT ${name}`);
    txDepth.set(db, depth + 1);
    try {
      const result = fn();
      db.exec(`RELEASE SAVEPOINT ${name}`);
      return result;
    } catch (error) {
      try {
        db.exec(`ROLLBACK TO SAVEPOINT ${name}`);
        db.exec(`RELEASE SAVEPOINT ${name}`);
      } catch {
        // 忽略回滚失败
      }
      throw error;
    } finally {
      txDepth.set(db, depth);
    }
  }

  db.exec('BEGIN IMMEDIATE');
  txDepth.set(db, 1);
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // 忽略回滚失败
    }
    throw error;
  } finally {
    txDepth.delete(db);
  }
}

/**
 * 运行时可变数据库句柄：备份恢复时需要关闭旧连接、替换数据文件并重新打开，
 * 所有服务通过该句柄取当前连接，避免缓存失效的 Database 引用。
 */
export class DbHandle {
  readonly dbPath: string;
  private current: Db | null;

  constructor(dbPath: string, db: Db) {
    this.dbPath = dbPath;
    this.current = db;
  }

  get(): Db {
    if (!this.current) throw new Error('数据库连接已关闭');
    return this.current;
  }

  get isOpen(): boolean {
    return this.current !== null;
  }

  replace(next: Db): void {
    if (this.current) {
      try {
        this.current.close();
      } catch {
        // 忽略旧连接关闭异常
      }
    }
    this.current = next;
  }

  close(): void {
    if (!this.current) return;
    const db = this.current;
    this.current = null;
    try {
      db.close();
    } catch {
      // 忽略关闭异常
    }
  }
}
