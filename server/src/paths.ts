import path from 'node:path';
import { isSea } from 'node:sea';
import { fileURLToPath } from 'node:url';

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

/** 开发模式（源码 ESM）下基于模块 URL 推导项目根；esbuild CJS 单文件 / SEA 下返回 null */
function resolveDevProjectRoot(): string | null {
  try {
    const currentUrl = import.meta.url;
    if (typeof currentUrl === 'string' && currentUrl.length > 0) {
      return path.resolve(path.dirname(fileURLToPath(currentUrl)), '../..');
    }
  } catch {
    // 忽略：打包为 CJS + SEA 后 import.meta.url 为空
  }
  return null;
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
  const devRoot = resolveDevProjectRoot();
  if (devRoot) return devRoot;
  throw new Error('无法定位开发模式项目根目录：请从项目源码（server/src）运行，或使用打包后的 MistakeBook.exe');
}

export function resolveDataDir(): string {
  return path.join(resolveAppRoot(), 'data');
}

/** 分发形态下的 skills 目录（<appRoot>/skills；SEA 首次启动若缺失会释放一份 SKILL.md） */
export function resolveSkillsDir(): string {
  return path.join(resolveAppRoot(), 'skills');
}

export function resolveSkillFilePath(): string {
  return path.join(resolveSkillsDir(), 'mistake-book', 'SKILL.md');
}
