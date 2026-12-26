import { strToU8, zipSync } from 'fflate';
import { assetUrl } from '@/api/client';
import type { QuestionDetail, QuestionImageRef } from '@/api/types';
import { bytesToBase64 } from './encoding';
import { formatDateTime } from './format';

export interface MarkdownExportOptions {
  title: string;
  includeKeyIdea: boolean;
  includeStandardAnswer: boolean;
  includeErrorInfo: boolean;
  includeTags: boolean;
}

export type MarkdownExportMode = 'zip' | 'single';

export interface MarkdownExportResult {
  filename: string;
  blob: Blob;
}

interface ExportContext {
  mode: MarkdownExportMode;
  files: Record<string, Uint8Array>;
}

function sanitizeAttachmentName(title: string): string {
  const cleaned = title
    .trim()
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .slice(0, 80);
  return cleaned || '错题组卷';
}

function extensionFromMime(mime: string): string {
  const lowered = mime.toLowerCase();
  if (lowered.includes('webp')) return 'webp';
  if (lowered.includes('png')) return 'png';
  if (lowered.includes('jpeg') || lowered.includes('jpg')) return 'jpg';
  if (lowered.includes('gif')) return 'gif';
  if (lowered.includes('svg')) return 'svg';
  return 'bin';
}

async function fetchAssetBytes(assetId: string): Promise<{ bytes: Uint8Array; mime: string }> {
  let response: Response;
  try {
    response = await fetch(assetUrl(assetId));
  } catch {
    throw new Error(`无法读取图片资源：${assetId}`);
  }
  if (!response.ok) {
    throw new Error(`读取图片资源失败（HTTP ${response.status}）：${assetId}`);
  }
  const mime = response.headers.get('content-type') ?? 'application/octet-stream';
  return { bytes: new Uint8Array(await response.arrayBuffer()), mime };
}

function escapeAlt(text: string): string {
  return text.replace(/[\[\]\\]/g, '\\$&');
}

async function appendImages(
  lines: string[],
  images: readonly QuestionImageRef[],
  prefix: string,
  ctx: ExportContext,
  fallbackAlt: string,
): Promise<void> {
  for (let index = 0; index < images.length; index += 1) {
    const image = images[index]!;
    const { bytes, mime } = await fetchAssetBytes(image.asset_id);
    const alt = escapeAlt(image.alt || `${fallbackAlt} ${index + 1}`);
    if (ctx.mode === 'zip') {
      const ext = extensionFromMime(mime);
      const filePath = `assets/${prefix}-${index + 1}.${ext}`;
      ctx.files[filePath] = bytes;
      lines.push(`![${alt}](${filePath})`, '');
    } else {
      lines.push(`![${alt}](data:${mime};base64,${bytesToBase64(bytes)})`, '');
    }
  }
}

async function appendSvg(
  lines: string[],
  svg: string | null,
  prefix: string,
  ctx: ExportContext,
  alt: string,
): Promise<void> {
  const content = (svg ?? '').trim();
  if (!content) return;
  if (ctx.mode === 'zip') {
    const filePath = `assets/${prefix}.svg`;
    ctx.files[filePath] = strToU8(content);
    lines.push(`![${alt}](${filePath})`, '');
  } else {
    lines.push('', content, '');
  }
}

/**
 * 生成 Markdown 导出：
 *   - zip：`卷名.md` + `assets/` 子目录（数据库内位图原样放入、SVG 写成 .svg 文件），适配 Obsidian / Typora 零断链；
 *   - single：单文件 .md，`<svg>` 直接内联，位图转 Base64 Data URI。
 */
export async function buildMarkdownExport(
  questions: readonly QuestionDetail[],
  options: MarkdownExportOptions,
  mode: MarkdownExportMode,
): Promise<MarkdownExportResult> {
  const title = options.title.trim() || '错题组卷';
  const safeTitle = sanitizeAttachmentName(title);
  const ctx: ExportContext = { mode, files: {} };

  const lines: string[] = [
    `# ${title}`,
    '',
    `> 共 ${questions.length} 题 · 生成时间：${formatDateTime(new Date().toISOString())} · MistakeBook 错题组卷`,
    '',
  ];

  for (let index = 0; index < questions.length; index += 1) {
    const question = questions[index]!;
    const number = index + 1;
    lines.push(`## ${number}. ${question.subject} · ${question.question_type}`, '');

    const contentMd = question.content_md.trim();
    if (contentMd) lines.push(contentMd, '');
    await appendSvg(lines, question.content_svg, `q${number}-stem`, ctx, '题干图形');
    await appendImages(lines, question.content_images, `q${number}-stem`, ctx, '题干图片');

    const keyIdeaMd = (question.key_idea_md ?? '').trim();
    const keyIdeaSvg = (question.key_idea_svg ?? '').trim();
    if (options.includeKeyIdea && (keyIdeaMd || keyIdeaSvg)) {
      lines.push('### 关键思路', '');
      if (keyIdeaMd) lines.push(keyIdeaMd, '');
      await appendSvg(lines, question.key_idea_svg, `q${number}-keyidea`, ctx, '关键思路图形');
    }

    const answerMd = (question.standard_answer_md ?? '').trim();
    const answerSvg = (question.standard_answer_svg ?? '').trim();
    if (
      options.includeStandardAnswer &&
      (answerMd || answerSvg || question.answer_images.length > 0)
    ) {
      lines.push('### 标准答案', '');
      if (answerMd) lines.push(answerMd, '');
      await appendSvg(lines, question.standard_answer_svg, `q${number}-answer`, ctx, '标准答案图形');
      await appendImages(lines, question.answer_images, `q${number}-answer`, ctx, '答案图片');
    }

    if (options.includeErrorInfo) {
      const errorLines: string[] = [];
      if (question.error_type) errorLines.push(`- 错因：${question.error_type}`);
      if (question.error_note?.trim()) errorLines.push(`- 错因备注：${question.error_note.trim()}`);
      if (question.source?.trim()) errorLines.push(`- 来源：${question.source.trim()}`);
      if (errorLines.length > 0) {
        lines.push('### 错因与来源', '', ...errorLines, '');
      }
    }

    if (options.includeTags && question.tags.length > 0) {
      lines.push('### 知识点标签', '');
      for (const tag of question.tags) {
        lines.push(`- ${tag.major_name} / ${tag.minor_name}`);
      }
      lines.push('');
    }

    if (index < questions.length - 1) {
      lines.push('---', '');
    }
  }

  if (mode === 'zip') {
    ctx.files[`${safeTitle}.md`] = strToU8(lines.join('\n'));
    const zipped = zipSync(ctx.files, { level: 6 });
    return {
      filename: `${safeTitle}.zip`,
      blob: new Blob([zipped], { type: 'application/zip' }),
    };
  }

  return {
    filename: `${safeTitle}.md`,
    blob: new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' }),
  };
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}
