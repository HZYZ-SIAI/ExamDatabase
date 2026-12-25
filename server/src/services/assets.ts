import { createHash, randomUUID } from 'node:crypto';
import { statSync } from 'node:fs';
import { ASSET_KINDS, type AssetKind } from '../../../shared/constants.ts';
import { badRequest, notFound, payloadTooLarge } from '../errors.ts';
import { type Db, withTransaction } from '../db/sqlite.ts';
import {
  ensureRecord,
  isRecord,
  nowIso,
  parseJsonArray,
  readEnum,
  readString,
} from '../util/validate.ts';

export const MAX_ASSET_BYTES = 20 * 1024 * 1024;
export const MAX_ASSET_BASE64_CHARS = Math.ceil(MAX_ASSET_BYTES / 3) * 4 + 4096;

export interface AssetMeta {
  id: string;
  kind: AssetKind;
  mime_type: string;
  sha256: string;
  size_bytes: number;
  filename: string | null;
  created_at: string;
}

export interface AssetUploadResult extends AssetMeta {
  deduplicated: boolean;
}

export interface AssetBlob extends AssetMeta {
  data: Uint8Array;
}

interface AssetRow {
  id: string;
  kind: AssetKind;
  mime_type: string;
  sha256: string;
  size_bytes: number | bigint;
  filename: string | null;
  created_at: string;
}

interface AssetBlobRow extends AssetRow {
  data: Uint8Array;
}

function toMeta(row: AssetRow): AssetMeta {
  return {
    id: row.id,
    kind: row.kind,
    mime_type: row.mime_type,
    sha256: row.sha256,
    size_bytes: Number(row.size_bytes),
    filename: row.filename,
    created_at: row.created_at,
  };
}

function decodeBase64Data(raw: string): { bytes: Uint8Array; mimeFromDataUrl: string | null } {
  let payload = raw;
  let mimeFromDataUrl: string | null = null;

  if (raw.startsWith('data:')) {
    const commaIndex = raw.indexOf(',');
    if (commaIndex === -1) {
      throw badRequest('data_base64 是无效的 Data URL', 'INVALID_BASE64');
    }
    const header = raw.slice(5, commaIndex);
    if (!header.toLowerCase().includes(';base64')) {
      throw badRequest('data_base64 的 Data URL 必须使用 base64 编码', 'INVALID_BASE64');
    }
    mimeFromDataUrl = header.split(';')[0]?.trim() || null;
    payload = raw.slice(commaIndex + 1);
  }

  const compact = payload.replace(/\s+/g, '');
  if (compact === '') {
    throw badRequest('data_base64 不能为空', 'INVALID_BASE64');
  }
  if (compact.length > MAX_ASSET_BASE64_CHARS) {
    throw payloadTooLarge(`资源体积超过上限 ${MAX_ASSET_BYTES} 字节`, { max_bytes: MAX_ASSET_BYTES });
  }
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(compact) || compact.length % 4 !== 0) {
    throw badRequest('data_base64 不是合法的 Base64 字符串', 'INVALID_BASE64');
  }

  const bytes = new Uint8Array(Buffer.from(compact, 'base64'));
  if (bytes.byteLength === 0) {
    throw badRequest('解码后的资源内容为空', 'INVALID_BASE64');
  }
  if (bytes.byteLength > MAX_ASSET_BYTES) {
    throw payloadTooLarge(`资源体积超过上限 ${MAX_ASSET_BYTES} 字节`, { max_bytes: MAX_ASSET_BYTES });
  }
  return { bytes, mimeFromDataUrl };
}

/**
 * 上传资源到 assets 表（BLOB）。按 (sha256, kind) 去重：命中已有资源时直接复用其 id。
 */
export function uploadAsset(db: Db, rawInput: unknown): AssetUploadResult {
  const input = ensureRecord(rawInput);
  const kind = readEnum(input, 'kind', ASSET_KINDS, { required: true })! as AssetKind;
  const dataBase64 = readString(input, 'data_base64', { required: true, allowEmpty: false })!;
  const filenameRaw = readString(input, 'filename', { maxLength: 255, trim: true });
  const filename = filenameRaw && filenameRaw.length > 0 ? filenameRaw : null;

  const { bytes, mimeFromDataUrl } = decodeBase64Data(dataBase64);

  const mimeRaw = readString(input, 'mime_type', { maxLength: 127, trim: true });
  const mimeType = mimeRaw && mimeRaw.length > 0 ? mimeRaw : mimeFromDataUrl;
  if (!mimeType) {
    throw badRequest('缺少必填字段 mime_type（或在 data_base64 中使用 data:<mime>;base64,... 形式）');
  }

  const sha256 = createHash('sha256').update(bytes).digest('hex');

  const existing = db
    .prepare(
      `SELECT id, kind, mime_type, sha256, size_bytes, filename, created_at
         FROM assets
        WHERE sha256 = ? AND kind = ?
        ORDER BY created_at ASC
        LIMIT 1`,
    )
    .get(sha256, kind) as AssetRow | undefined;
  if (existing) {
    return { ...toMeta(existing), deduplicated: true };
  }

  const id = randomUUID();
  const createdAt = nowIso();
  db.prepare(
    `INSERT INTO assets (id, kind, mime_type, sha256, size_bytes, filename, data, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, kind, mimeType, sha256, bytes.byteLength, filename, bytes, createdAt);

  return {
    id,
    kind,
    mime_type: mimeType,
    sha256,
    size_bytes: bytes.byteLength,
    filename,
    created_at: createdAt,
    deduplicated: false,
  };
}

export function getAssetMeta(db: Db, id: string): AssetMeta | null {
  const row = db
    .prepare(
      'SELECT id, kind, mime_type, sha256, size_bytes, filename, created_at FROM assets WHERE id = ?',
    )
    .get(id) as AssetRow | undefined;
  return row ? toMeta(row) : null;
}

export function requireAssetMeta(db: Db, id: string): AssetMeta {
  const meta = getAssetMeta(db, id);
  if (!meta) throw notFound(`资源不存在：${id}`, 'ASSET_NOT_FOUND');
  return meta;
}

export function getAssetBlob(db: Db, id: string): AssetBlob | null {
  const row = db
    .prepare(
      'SELECT id, kind, mime_type, sha256, size_bytes, filename, created_at, data FROM assets WHERE id = ?',
    )
    .get(id) as AssetBlobRow | undefined;
  if (!row) return null;
  return { ...toMeta(row), data: new Uint8Array(row.data) };
}

/**
 * 检查资源存在且类型符合预期；返回缺漏/类型不符的说明（不抛异常）。
 */
export function findAssetKindProblems(
  db: Db,
  refs: Array<{ id: string; expectedKind: AssetKind }>,
): Array<{ id: string; expected_kind: AssetKind; actual_kind: AssetKind | null; reason: 'missing' | 'kind_mismatch' }> {
  if (refs.length === 0) return [];
  const uniqueIds = [...new Set(refs.map((ref) => ref.id))];
  const placeholders = uniqueIds.map(() => '?').join(',');
  const rows = db
    .prepare(`SELECT id, kind FROM assets WHERE id IN (${placeholders})`)
    .all(...uniqueIds) as Array<{ id: string; kind: AssetKind }>;
  const actual = new Map(rows.map((row) => [row.id, row.kind]));
  const problems: Array<{
    id: string;
    expected_kind: AssetKind;
    actual_kind: AssetKind | null;
    reason: 'missing' | 'kind_mismatch';
  }> = [];
  for (const ref of refs) {
    const kind = actual.get(ref.id) ?? null;
    if (kind === null) {
      problems.push({ id: ref.id, expected_kind: ref.expectedKind, actual_kind: null, reason: 'missing' });
    } else if (kind !== ref.expectedKind) {
      problems.push({ id: ref.id, expected_kind: ref.expectedKind, actual_kind: kind, reason: 'kind_mismatch' });
    }
  }
  return problems;
}

function collectReferencedAssetIds(db: Db): Set<string> {
  const referenced = new Set<string>();
  const add = (value: unknown): void => {
    if (typeof value === 'string' && value.length > 0) referenced.add(value);
  };

  const questionRows = db
    .prepare('SELECT content_images, answer_images FROM questions')
    .all() as Array<{ content_images: string | null; answer_images: string | null }>;
  for (const row of questionRows) {
    for (const item of parseJsonArray<unknown>(row.content_images)) {
      if (isRecord(item)) add(item.asset_id);
    }
    for (const item of parseJsonArray<unknown>(row.answer_images)) {
      if (isRecord(item)) add(item.asset_id);
    }
  }

  const attemptRows = db
    .prepare('SELECT annotation_json_asset_id, annotation_png_asset_id, draft_pages_json FROM attempt_logs')
    .all() as Array<{
    annotation_json_asset_id: string | null;
    annotation_png_asset_id: string | null;
    draft_pages_json: string | null;
  }>;
  for (const row of attemptRows) {
    add(row.annotation_json_asset_id);
    add(row.annotation_png_asset_id);
    for (const page of parseJsonArray<unknown>(row.draft_pages_json)) {
      if (isRecord(page)) {
        add(page.json_asset_id);
        add(page.png_asset_id);
      }
    }
  }

  const requestRows = db
    .prepare(
      `SELECT annotation_png_asset_id, annotation_json_asset_id,
              draft_png_asset_ids_json, draft_pages_json
         FROM ai_requests`,
    )
    .all() as Array<{
    annotation_png_asset_id: string | null;
    annotation_json_asset_id: string | null;
    draft_png_asset_ids_json: string | null;
    draft_pages_json: string | null;
  }>;
  for (const row of requestRows) {
    add(row.annotation_png_asset_id);
    add(row.annotation_json_asset_id);
    for (const id of parseJsonArray<unknown>(row.draft_png_asset_ids_json)) add(id);
    for (const page of parseJsonArray<unknown>(row.draft_pages_json)) {
      if (isRecord(page)) {
        add(page.json_asset_id);
        add(page.png_asset_id);
      }
    }
  }

  return referenced;
}

export interface AssetGcResult {
  deleted_assets: number;
  freed_bytes: number;
}

/**
 * 孤立资源清理：删除未被任何题目 / 留档 / 求助请求引用的 assets 行（含 BLOB）。
 * 被引用的资源永远不会被触碰（attempt_logs 的 ON DELETE RESTRICT 是最后一道保险）。
 */
export function collectOrphanAssets(db: Db): AssetGcResult {
  return withTransaction(db, () => {
    const referenced = collectReferencedAssetIds(db);
    const rows = db.prepare('SELECT id, size_bytes FROM assets').all() as Array<{
      id: string;
      size_bytes: number | bigint;
    }>;
    const orphans = rows.filter((row) => !referenced.has(row.id));
    if (orphans.length === 0) return { deleted_assets: 0, freed_bytes: 0 };

    let deleted = 0;
    let freedBytes = 0;
    const CHUNK = 400;
    for (let index = 0; index < orphans.length; index += CHUNK) {
      const chunk = orphans.slice(index, index + CHUNK);
      const placeholders = chunk.map(() => '?').join(',');
      const result = db
        .prepare(`DELETE FROM assets WHERE id IN (${placeholders})`)
        .run(...chunk.map((row) => row.id));
      const deletedInChunk = Number(result.changes);
      deleted += deletedInChunk;
      if (deletedInChunk === chunk.length) {
        freedBytes += chunk.reduce((sum, row) => sum + Number(row.size_bytes), 0);
      } else {
        freedBytes += chunk.reduce((sum, row) => sum + Number(row.size_bytes), 0);
      }
    }

    return { deleted_assets: deleted, freed_bytes: freedBytes };
  });
}

export interface VacuumResult {
  size_before_bytes: number;
  size_after_bytes: number;
}

export function fileSizeOrZero(filePath: string): number {
  try {
    return statSync(filePath).size;
  } catch {
    return 0;
  }
}

/** 执行 SQLite VACUUM 回收空闲页（必须在事务外调用） */
export function vacuumDatabase(db: Db, dbPath: string): VacuumResult {
  const before = fileSizeOrZero(dbPath);
  db.exec('VACUUM');
  const after = fileSizeOrZero(dbPath);
  return { size_before_bytes: before, size_after_bytes: after };
}
