import DOMPurify from 'dompurify';
import katex from 'katex';
import { marked } from 'marked';
import 'katex/contrib/mhchem';

const cache = new Map<string, string>();
const CACHE_LIMIT = 120;

let markedConfigured = false;

function ensureMarked(): void {
  if (markedConfigured) return;
  markedConfigured = true;
  marked.setOptions({ gfm: true, breaks: true });
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderMathToHtml(tex: string, display: boolean): string {
  try {
    return katex.renderToString(tex, {
      displayMode: display,
      throwOnError: false,
      strict: 'ignore',
      trust: false,
      output: 'htmlAndMathml',
    });
  } catch {
    return `<code class="mb-math-error">${escapeHtml(tex)}</code>`;
  }
}

/**
 * 把 Markdown（含 $...$ / $$...$$ / \\(...\\) / \\[...\\] 中的 KaTeX + mhchem 公式）渲染为经过
 * DOMPurify 净化的 HTML。
 *
 * 流程：先抽取公式为占位符（避免 Markdown 破坏 LaTeX 反斜杠 / 下划线）→ marked 解析 →
 * DOMPurify 净化 → 回填 KaTeX HTML（trust:false，安全转义）→ 还原转义的美元符号。
 */
export function renderMarkdownWithMath(raw: string): string {
  const source = raw ?? '';
  if (source.trim() === '') return '';

  const cached = cache.get(source);
  if (cached !== undefined) return cached;

  ensureMarked();

  interface MathEntry {
    display: boolean;
    html: string;
  }
  const maths: MathEntry[] = [];
  const putMath = (texRaw: string, display: boolean): string => {
    const index = maths.length;
    const tex = texRaw.trim();
    maths.push({ display, html: renderMathToHtml(tex, display) });
    return display ? `\n\n@@MBMATH${index}@@\n\n` : `@@MBMATH${index}@@`;
  };

  let text = source.replace(/\r\n?/g, '\n');
  // 保护转义美元符号（\$），避免被当成行内公式定界符
  text = text.replace(/\\\$/g, '@@MBDOLLAR@@');

  // 块级公式：$$...$$ 与 \[...\]
  text = text.replace(/\$\$([\s\S]+?)\$\$/g, (_match: string, tex: string) => putMath(tex, true));
  text = text.replace(/\\\[([\s\S]+?)\\\]/g, (_match: string, tex: string) => putMath(tex, true));
  // 行内公式：\(...\)
  text = text.replace(/\\\(([\s\S]+?)\\\)/g, (_match: string, tex: string) => putMath(tex, false));
  // 行内公式：$...$（开 $ 后不能是空白、闭 $ 前不能是空白或反斜杠，且不跨行）
  text = text.replace(
    /(^|[^\\])\$(?!\s)((?:\\.|[^$\\\n])+?)(?<![\s\\])\$/g,
    (_match: string, prefix: string, tex: string) => `${prefix}${putMath(tex, false)}`,
  );
  // 还原转义美元符号（保留反斜杠交由 Markdown 处理为转义）
  text = text.replace(/@@MBDOLLAR@@/g, '\\$');

  const rawHtml = marked.parse(text) as string;
  const clean = DOMPurify.sanitize(rawHtml, {
    FORBID_TAGS: ['style', 'script', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'textarea', 'select'],
    FORBID_ATTR: ['style'],
    ADD_ATTR: ['target'],
  }) as string;

  let html = clean;
  maths.forEach((math, index) => {
    const token = `@@MBMATH${index}@@`;
    if (math.display) {
      const blockHtml = `<div class="mb-math-display">${math.html}</div>`;
      const paragraphPattern = new RegExp(`<p>\\s*${token}\\s*</p>`, 'g');
      if (paragraphPattern.test(html)) {
        html = html.replace(paragraphPattern, blockHtml);
      } else {
        html = html.replaceAll(token, blockHtml);
      }
    } else {
      html = html.replaceAll(token, `<span class="mb-math-inline">${math.html}</span>`);
    }
  });

  if (cache.size >= CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(source, html);
  return html;
}
