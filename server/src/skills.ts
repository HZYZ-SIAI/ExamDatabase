import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { getAsset } from 'node:sea';
import { describeError } from './errors.ts';
import { isPackagedSea, resolveAppRoot, resolveSkillFilePath } from './paths.ts';

export interface SkillReleaseResult {
  path: string;
  released: boolean;
  note?: string;
}

const SEA_SKILL_KEYS = ['skills/mistake-book/SKILL.md', 'releases/skills/mistake-book/SKILL.md'] as const;

/** 读取 SKILL.md 全文（优先已释放的磁盘文件；缺失时回退 SEA 资源 / 开发模式仓库源文件） */
export function loadSkillContent(): string | null {
  const target = resolveSkillFilePath();
  if (existsSync(target)) {
    try {
      return readFileSync(target, 'utf8');
    } catch {
      // 继续回退
    }
  }
  if (isPackagedSea()) {
    for (const key of SEA_SKILL_KEYS) {
      try {
        const asset = getAsset(key, 'utf8');
        const content = typeof asset === 'string' ? asset : Buffer.from(asset).toString('utf8');
        if (content) return content;
      } catch {
        // 尝试下一个内嵌 key
      }
    }
    return null;
  }
  try {
    const source = path.join(resolveAppRoot(), 'skills', 'mistake-book', 'SKILL.md');
    return existsSync(source) ? readFileSync(source, 'utf8') : null;
  } catch {
    return null;
  }
}

/**
 * 启动时确保 <appRoot>/skills/mistake-book/SKILL.md 存在：
 *   - 已存在：不动
 *   - 缺失且为 SEA 打包运行：从内嵌资源 releases/skills/mistake-book/SKILL.md（或 skills/mistake-book/SKILL.md）释放一份
 *   - 开发模式：从仓库源文件拷贝（通常路径相同直接跳过）
 */
export function ensureSkillFile(): SkillReleaseResult {
  const target = resolveSkillFilePath();
  if (existsSync(target)) {
    return { path: target, released: false };
  }

  let content: string | null = null;

  if (isPackagedSea()) {
    for (const key of SEA_SKILL_KEYS) {
      try {
        const asset = getAsset(key, 'utf8');
        content = typeof asset === 'string' ? asset : Buffer.from(asset).toString('utf8');
        if (content) break;
      } catch {
        // 尝试下一个内嵌 key
      }
    }
    if (content === null) {
      return { path: target, released: false, note: 'SEA 内嵌技能资源缺失，未能释放 SKILL.md' };
    }
  } else {
    const source = path.join(resolveAppRoot(), 'skills', 'mistake-book', 'SKILL.md');
    if (!existsSync(source)) {
      return { path: target, released: false, note: '开发模式下缺少 skills/mistake-book/SKILL.md' };
    }
    content = readFileSync(source, 'utf8');
  }

  try {
    mkdirSync(path.dirname(target), { recursive: true });
    const tempPath = `${target}.${process.pid}.tmp`;
    writeFileSync(tempPath, content, 'utf8');
    renameSync(tempPath, target);
    return { path: target, released: true };
  } catch (error) {
    return { path: target, released: false, note: `释放 SKILL.md 失败：${describeError(error)}` };
  }
}
