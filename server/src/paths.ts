import path from 'node:path';
import { isSea } from 'node:sea';
import { fileURLToPath } from 'node:url';

const moduleDir = path.dirname(fileURLToPath(import.meta.url));

export const DB_FILENAME = 'mistakes.db';
export const CONFIG_FILENAME = 'config.json';
export const BACKUPS_DIRNAME = 'backups';

export function isPackagedSea(): boolean {
  try {
    return isSea();
  } catch {
    return false;
  }
}

/**
 * 应用根目录：
 *   - 打包后的 SEA 可执行文件：可执行文件所在目录（path.dirname(process.execPath)）
 *   - 开发模式：项目根目录（本文件位于 server/src 或 server/dist，向上两级）
 * 严禁使用 process.cwd()，确保移动硬盘换盘符 / 从任意目录启动都能定位数据。
 */
export function resolveAppRoot(): string {
  if (isPackagedSea()) {
    return path.dirname(process.execPath);
  }
  return path.resolve(moduleDir, '../..');
}

export function resolveDataDir(): string {
  return path.join(resolveAppRoot(), 'data');
}
