import { readFileSync } from 'node:fs';
import { getAsset, isSea } from 'node:sea';
import { describeError } from '../errors.ts';
import { seedKnowledge, type SeedResult } from './seed.ts';
import { type Db, withTransaction } from './sqlite.ts';

let cachedSchemaSql: string | null = null;

/** 读取基线 schema：开发模式读源码文件；SEA 打包后从 SEA assets (`db/schema.sql`) 读取 */
export function loadSchemaSql(): string {
  if (cachedSchemaSql !== null) return cachedSchemaSql;

  let sql: string | null = null;
  let fileError: unknown = null;
  try {
    sql = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
  } catch (error) {
    fileError = error;
  }

  if (!sql && isSea()) {
    try {
      const asset = getAsset('db/schema.sql', 'utf8');
      sql = typeof asset === 'string' ? asset : Buffer.from(asset).toString('utf8');
    } catch (error) {
      throw new Error(`无法从 SEA 资源 db/schema.sql 读取 schema：${describeError(error)}`);
    }
  }

  if (!sql) {
    throw new Error(`无法读取 schema.sql：${describeError(fileError)}`);
  }
  cachedSchemaSql = sql;
  return sql;
}

function tableColumns(db: Db, table: string): string[] {
  const rows = db.prepare(`PRAGMA table_info('${table}')`).all() as Array<{ name: string }>;
  return rows.map((row) => row.name);
}

/** 应用基线 schema 并执行向后兼容的增量列升级（幂等） */
export function applySchema(db: Db): void {
  const baseline = db
    .prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = 'assets'")
    .get();
  if (!baseline) {
    withTransaction(db, () => {
      db.exec(loadSchemaSql());
    });
  }

  const aiCols = tableColumns(db, 'ai_requests');
  if (aiCols.length > 0) {
    if (!aiCols.includes('annotation_json_asset_id')) {
      db.exec(
        "ALTER TABLE ai_requests ADD COLUMN annotation_json_asset_id TEXT REFERENCES assets (id) ON DELETE SET NULL",
      );
    }
    if (!aiCols.includes('draft_pages_json')) {
      db.exec("ALTER TABLE ai_requests ADD COLUMN draft_pages_json TEXT NOT NULL DEFAULT '[]'");
    }
  }

  db.exec('PRAGMA user_version = 2');
}

/** 启动时初始化：基线 schema + 增量升级 + 幂等种子数据 */
export function initializeDatabase(db: Db): SeedResult {
  applySchema(db);
  return seedKnowledge(db);
}
