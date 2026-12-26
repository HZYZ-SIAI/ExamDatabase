import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AssetKind, Subject } from '../../shared/constants.ts';
import { initializeDatabase } from '../src/db/migrate.ts';
import { openMistakeDatabase, type Db } from '../src/db/sqlite.ts';
import { uploadAsset } from '../src/services/assets.ts';

export interface TestDatabase {
  dataDir: string;
  dbPath: string;
  db: Db;
  cleanup: () => void;
}

export function createTestDatabase(prefix = 'mistakebook-test-'): TestDatabase {
  const dataDir = mkdtempSync(path.join(tmpdir(), prefix));
  const dbPath = path.join(dataDir, 'mistakes.db');
  const db = openMistakeDatabase(dbPath);
  initializeDatabase(db);
  let cleaned = false;
  return {
    dataDir,
    dbPath,
    db,
    cleanup() {
      if (cleaned) return;
      cleaned = true;
      try {
        db.close();
      } catch {
        // 可能已被测试关闭
      }
      rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

export function findMinorId(db: Db, subject: Subject, majorName: string, minorName: string): number {
  const row = db
    .prepare(
      `SELECT m.id AS id
         FROM minor_categories m
         JOIN major_categories c ON c.id = m.major_id
        WHERE c.subject = ? AND c.name = ? AND m.name = ?`,
    )
    .get(subject, majorName, minorName) as { id: number | bigint } | undefined;
  if (!row) throw new Error(`找不到细类：${subject} / ${majorName} / ${minorName}`);
  return Number(row.id);
}

export function findMajorId(db: Db, subject: Subject, majorName: string): number {
  const row = db
    .prepare('SELECT id FROM major_categories WHERE subject = ? AND name = ?')
    .get(subject, majorName) as { id: number | bigint } | undefined;
  if (!row) throw new Error(`找不到大类：${subject} / ${majorName}`);
  return Number(row.id);
}

export function toBase64(textOrBytes: string | Uint8Array): string {
  return Buffer.from(textOrBytes).toString('base64');
}

export function uploadTestAsset(
  db: Db,
  kind: AssetKind,
  content: string | Uint8Array,
  mimeType = 'image/png',
  filename?: string,
) {
  return uploadAsset(db, {
    kind,
    mime_type: mimeType,
    data_base64: toBase64(content),
    ...(filename ? { filename } : {}),
  });
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
