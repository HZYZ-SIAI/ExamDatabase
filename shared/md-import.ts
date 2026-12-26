import {
  ERROR_TYPES,
  QUESTION_TYPES,
  SUBJECTS,
  isValidQuestionType,
  type ErrorType,
  type Subject,
} from './constants.ts';

export interface MdImportTaxonomyMinor {
  id: number;
  name: string;
}

export interface MdImportTaxonomyMajor {
  id: number;
  name: string;
  book_label?: string;
  minors: readonly MdImportTaxonomyMinor[];
}

export interface MdImportTaxonomySubject {
  subject: Subject;
  majors: readonly MdImportTaxonomyMajor[];
}

export interface MdImportTaxonomy {
  subjects: readonly MdImportTaxonomySubject[];
}

export interface MdImportMatchedTag {
  minor_id: number;
  minor_name: string;
  major_id: number;
  major_name: string;
  subject: Subject;
  source_line: string;
}

export interface MdImportCreateRequest {
  key: string;
  subject: Subject;
  major_id: number;
  major_name: string;
  name: string;
  /** true：AI 明确写了 create：；false：未匹配已有细类但未写 create： */
  explicit_create: boolean;
  source_line: string;
}

export type MdImportCreateChoice = 'create' | 'skip';

export interface MdImportApplyPayload {
  subject: Subject | null;
  question_type: string;
  content_md: string;
  content_svg: string;
  key_idea_md: string;
  key_idea_svg: string;
  standard_answer_md: string;
  standard_answer_svg: string;
  error_type: ErrorType | '';
  error_note: string;
  source: string;
  mastery_score?: number;
  minor_ids: number[];
}

export interface MdImportParseResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
  subject: Subject | null;
  question_type: string;
  raw_subject: string;
  raw_question_type: string;
  error_type: ErrorType | null;
  error_note: string;
  source: string;
  mastery_score?: number;
  content_md: string;
  content_svg: string;
  key_idea_md: string;
  key_idea_svg: string;
  standard_answer_md: string;
  standard_answer_svg: string;
  matched_tags: MdImportMatchedTag[];
  create_requests: MdImportCreateRequest[];
  ignored_tag_lines: string[];
}

type SectionKey =
  | 'meta'
  | 'stem'
  | 'key'
  | 'answer'
  | 'tags'
  | 'errorNote'
  | 'stemSvg'
  | 'keySvg'
  | 'answerSvg'
  | 'unknown';

type ParsedSections = Partial<Record<Exclude<SectionKey, 'unknown'>, string[]>>;

const SECTION_ALIASES: Record<Exclude<SectionKey, 'unknown'>, string[]> = {
  meta: ['基本信息', '基本资料', '基本信息表', '元信息', '元数据', '信息', 'meta', 'basicinfo', 'basic'],
  stem: ['题干', '题目', '题目内容', '题干内容', '题目markdown', '题干markdown', 'question', 'content', 'stem'],
  key: ['关键思路', '解题思路', '思路', '关键思路markdown', '关键思路md', 'keyidea', 'idea'],
  answer: ['标准答案', '答案', '解答', '答案解析', '标准答案markdown', '标准答案md', 'answer', 'solution'],
  tags: ['知识点', '知识点标签', '知识标签', '标签', '分类标签', '知识点分类', 'knowledge', 'tags', 'knowledgetags'],
  errorNote: ['错因备注', '错因说明', '错因补充', '错误备注', 'errornote'],
  stemSvg: ['题干svg', '题目svg', '题干图形', '题目图形', 'stemsvg'],
  keySvg: ['关键思路svg', '思路svg', '关键思路图形', 'keyideasvg'],
  answerSvg: ['标准答案svg', '答案svg', '标准答案图形', 'answersvg'],
};

const SECTION_LOOKUP: Map<string, Exclude<SectionKey, 'unknown'>> = (() => {
  const map = new Map<string, Exclude<SectionKey, 'unknown'>>();
  for (const [key, aliases] of Object.entries(SECTION_ALIASES) as Array<
    [Exclude<SectionKey, 'unknown'>, string[]]
  >) {
    for (const alias of aliases) map.set(alias.toLowerCase(), key);
  }
  return map;
})();

const META_KEY_MAP: Record<
  string,
  'subject' | 'question_type' | 'error_type' | 'error_note' | 'source' | 'mastery' | 'tags'
> = {
  科目: 'subject',
  subject: 'subject',
  题型: 'question_type',
  题目类型: 'question_type',
  题目题型: 'question_type',
  questiontype: 'question_type',
  type: 'question_type',
  错因: 'error_type',
  错误类型: 'error_type',
  错因类型: 'error_type',
  errortype: 'error_type',
  错因备注: 'error_note',
  错因说明: 'error_note',
  错误备注: 'error_note',
  errornote: 'error_note',
  来源: 'source',
  题目来源: 'source',
  source: 'source',
  掌握度: 'mastery',
  掌握分数: 'mastery',
  mastery: 'mastery',
  masteryscore: 'mastery',
  知识点: 'tags',
  知识点标签: 'tags',
  标签: 'tags',
  tags: 'tags',
  knowledge: 'tags',
  knowledgetags: 'tags',
};

function createEmptyResult(): MdImportParseResult {
  return {
    ok: false,
    errors: [],
    warnings: [],
    subject: null,
    question_type: '',
    raw_subject: '',
    raw_question_type: '',
    error_type: null,
    error_note: '',
    source: '',
    content_md: '',
    content_svg: '',
    key_idea_md: '',
    key_idea_svg: '',
    standard_answer_md: '',
    standard_answer_svg: '',
    matched_tags: [],
    create_requests: [],
    ignored_tag_lines: [],
  };
}

function normalizeLoose(value: string): string {
  return value
    .replace(/[\u3000\s]+/g, ' ')
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .trim()
    .toLowerCase();
}

function normalizeNameForMatch(value: string): string {
  return normalizeLoose(value).replace(/\s+/g, '');
}

function normalizeMetaKey(value: string): string {
  return value.replace(/[*_`"'\s]/g, '').toLowerCase();
}

function cleanScalarValue(raw: string): string {
  return raw
    .trim()
    .replace(/^[*_`"'“”‘’《》]+/, '')
    .replace(/[*_`"'“”‘’]+$/, '')
    .replace(/[。；;]+$/, '')
    .trim();
}

function cleanTagLine(raw: string): string {
  return raw
    .trim()
    .replace(/^[-*+•]\s*/, '')
    .replace(/^\d+[.)、]\s*/, '')
    .replace(/^[（(]\d+[）)]\s*/, '')
    .replace(/\*\*|__|`/g, '')
    .trim();
}

/** 去掉泛型括号注释，例如「数学（人教A版）」→「数学」 */
function stripAnyTrailingParenthetical(text: string): string {
  const match = text.match(/^(.+?)\s*[（(][^（）()]*[）)]\s*$/);
  return match ? (match[1] ?? '').trim() : text;
}

/** 去掉「细类名称 / 新细类 / 已有」这类说明性括号；真实名称里的括号（如 函数（凹凸性））保留 */
function stripGenericParenthetical(text: string): string {
  const match = text.match(/^(.+?)\s*[（(]\s*([^（）()]*?)\s*[）)]\s*$/);
  if (!match) return text;
  const prefix = (match[1] ?? '').trim();
  const note = (match[2] ?? '').trim();
  if (!prefix) return text;
  if (note === prefix) return prefix;
  if (/^(细类|细类名称|新细类|待创建|新建|暂缺|已有|已有细类|新|手动|留空|名称|minor|create|新细类名称)$/i.test(note)) {
    return prefix;
  }
  return text;
}

function normalizeCreateName(raw: string): string {
  let name = raw.trim().replace(/[。.;；,，]+$/, '').trim();
  name = name.replace(/^[`"'“”‘’]+/, '').replace(/[`"'“”‘’]+$/, '').trim();
  name = stripGenericParenthetical(name);
  return name.replace(/\s+/g, ' ').trim();
}

function unwrapOuterFence(text: string): string {
  const trimmed = text.trim();
  if (!trimmed.startsWith('```') || !trimmed.endsWith('```')) return trimmed;
  const lines = trimmed.split('\n');
  if (lines.length < 3) return trimmed;
  if (
    !/^\s*`{3,}[a-zA-Z0-9_+-]*\s*$/.test(lines[0] ?? '') ||
    !/^\s*`{3,}\s*$/.test(lines[lines.length - 1] ?? '')
  ) {
    return trimmed;
  }
  return lines.slice(1, -1).join('\n').trim();
}

function extractFrontmatter(text: string): { body: string; metaLines: string[] } {
  const lines = text.split('\n');
  if ((lines[0] ?? '').trim() !== '---') return { body: text, metaLines: [] };
  let end = -1;
  for (let index = 1; index < lines.length; index += 1) {
    if ((lines[index] ?? '').trim() === '---') {
      end = index;
      break;
    }
  }
  if (end <= 1) return { body: text, metaLines: [] };
  return {
    body: lines.slice(end + 1).join('\n'),
    metaLines: lines.slice(1, end),
  };
}

function canonicalSection(headingRaw: string): SectionKey {
  let heading = headingRaw.replace(/[*_`]/g, '').trim();
  heading = heading.replace(/[：:]\s*$/, '').trim();
  heading = stripAnyTrailingParenthetical(heading);
  heading = heading.replace(/\s+/g, '');
  return SECTION_LOOKUP.get(heading.toLowerCase()) ?? 'unknown';
}

function parseFenceLine(line: string): { char: string; length: number; info: string } | null {
  const match = line.match(/^\s*(`{3,}|~{3,})\s*([^\s`~]*)\s*$/);
  if (!match) return null;
  const marker = match[1] ?? '';
  return { char: marker[0] ?? '`', length: marker.length, info: (match[2] ?? '').toLowerCase() };
}

function splitSections(text: string): ParsedSections {
  const sections: ParsedSections = {};
  const lines = text.split('\n');
  let current: Exclude<SectionKey, 'unknown'> | null = null;
  let openFence: { char: string; length: number } | null = null;

  for (const line of lines) {
    const fence = parseFenceLine(line);
    if (openFence) {
      if (current) sections[current]!.push(line);
      if (
        fence &&
        fence.char === openFence.char &&
        fence.length >= openFence.length &&
        fence.info === ''
      ) {
        openFence = null;
      }
      continue;
    }
    if (fence) {
      if (current) sections[current]!.push(line);
      openFence = { char: fence.char, length: fence.length };
      continue;
    }

    const heading = line.match(/^\s{0,3}(#{1,2})\s+(.+?)\s*#*\s*$/);
    if (heading) {
      const key = canonicalSection(heading[2] ?? '');
      if (key === 'unknown') {
        current = null;
      } else {
        if (!sections[key]) sections[key] = [];
        current = key;
      }
      continue;
    }
    if (current) sections[current]!.push(line);
  }
  return sections;
}

function trimSection(lines: string[] | undefined): string[] {
  if (!lines) return [];
  const result = [...lines];
  const isSeparator = (line: string): boolean => /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line);
  while (result.length > 0 && (result[0] ?? '').trim() === '') result.shift();
  while (result.length > 0 && (result[result.length - 1] ?? '').trim() === '') result.pop();
  while (result.length > 0 && isSeparator(result[result.length - 1] ?? '')) {
    result.pop();
    while (result.length > 0 && (result[result.length - 1] ?? '').trim() === '') result.pop();
  }
  while (result.length > 0 && isSeparator(result[0] ?? '')) {
    result.shift();
    while (result.length > 0 && (result[0] ?? '').trim() === '') result.shift();
  }
  return result;
}

function extractSvgFromLines(lines: string[]): { md: string; svg: string } {
  const markdownLines: string[] = [];
  const svgParts: string[] = [];
  let mode: 'none' | 'markdown' | 'svg' = 'none';
  let buffer: string[] = [];
  let openingLine = '';

  for (const line of lines) {
    const fence = parseFenceLine(line);
    if (mode === 'none') {
      if (fence) {
        const isSvgFence = ['svg', 'image/svg+xml', 'xml+svg'].includes(fence.info);
        if (isSvgFence) {
          mode = 'svg';
          buffer = [];
          openingLine = line;
        } else {
          mode = 'markdown';
          buffer = [line];
        }
      } else {
        markdownLines.push(line);
      }
      continue;
    }
    if (mode === 'svg') {
      if (fence && fence.info === '' && fence.char === (openingLine.trim()[0] ?? '`')) {
        const content = buffer.join('\n').trim();
        if (content) svgParts.push(content);
        mode = 'none';
        buffer = [];
        openingLine = '';
      } else {
        buffer.push(line);
      }
      continue;
    }
    buffer.push(line);
    if (fence && fence.info === '') {
      markdownLines.push(...buffer);
      buffer = [];
      mode = 'none';
    }
  }
  if (mode === 'svg') markdownLines.push(openingLine, ...buffer);
  else if (mode === 'markdown') markdownLines.push(...buffer);

  return {
    md: markdownLines.join('\n').trim(),
    svg: svgParts.join('\n').trim(),
  };
}

function extractSvgOnly(lines: string[]): string {
  if (lines.length === 0) return '';
  let text = lines.join('\n').trim();
  const fence = text.match(
    /^(?:`{3,}|~{3,})\s*(?:svg|xml|image\/svg\+xml)?\s*\n([\s\S]*?)\n(?:`{3,}|~{3,})\s*$/i,
  );
  if (fence) text = (fence[1] ?? '').trim();
  return text;
}

function parseMetadataEntry(rawLine: string): { key: string; value: string } | null {
  let line = rawLine.trim();
  if (!line) return null;
  line = line.replace(/^[-*+•]\s*/, '').trim();
  if (!line) return null;
  const match = line.match(/^(?:\*\*|__)?\s*([^:：\n]{1,28}?)\s*(?:\*\*|__)?\s*[:：]\s*(.*)$/);
  if (!match) return null;
  return { key: normalizeMetaKey(match[1] ?? ''), value: (match[2] ?? '').trim() };
}

function detectSubject(line: string): { subject: Subject; rest: string } | null {
  const trimmed = line.trim();
  for (const subject of SUBJECTS) {
    if (trimmed.startsWith(subject)) {
      return {
        subject,
        rest: trimmed.slice(subject.length).replace(/^[\s>＞|｜/→\-—:：]+/, ''),
      };
    }
  }
  const match = trimmed.match(/(语文|数学|英语|物理|化学|生物)\s*[>＞|｜/→]/);
  if (match && match.index !== undefined) {
    const subject = match[1] as Subject;
    const rest = trimmed
      .slice(match.index + (match[0]?.length ?? 0))
      .replace(/^[\s>＞|｜/→\-—:：]+/, '');
    return { subject, rest };
  }
  return null;
}

function looksLikeTagLine(line: string): boolean {
  if (!line || line.startsWith('```')) return false;
  const subjectInfo = detectSubject(line);
  if (!subjectInfo) return false;
  return /[>＞|｜/→]/.test(line) || /create\s*[:：]/i.test(line);
}

function splitMajorAndTarget(
  rest: string,
  majors: readonly MdImportTaxonomyMajor[],
): { major: MdImportTaxonomyMajor; target: string } | null {
  if (!rest.trim() || majors.length === 0) return null;
  const sorted = [...majors].sort(
    (left, right) => normalizeNameForMatch(right.name).length - normalizeNameForMatch(left.name).length,
  );

  // 1) 优先使用 > / | / → 等明确层级分隔符
  const preferred = rest.match(/^(.*?)\s*(?:>|＞|\||｜|→|⇒|=>)\s*(.*)$/);
  if (preferred) {
    const majorPart = (preferred[1] ?? '').trim();
    const targetPart = (preferred[2] ?? '').trim();
    const major = sorted.find(
      (item) => normalizeNameForMatch(item.name) === normalizeNameForMatch(majorPart),
    );
    if (major && targetPart) return { major, target: targetPart };
  }

  // 2) 大类名直接作为前缀（允许分隔符为 / 等，细类名中的 / 会被完整保留）
  for (const major of sorted) {
    const name = major.name.trim();
    if (rest.startsWith(name)) {
      const target = rest.slice(name.length).replace(/^[\s>＞|｜/→\-—:：]+/, '').trim();
      if (target) return { major, target };
    }
  }

  // 3) 用第一个 / 分隔大类与细类（大类别名中的空格可能被 AI 改写）
  const slashIndex = rest.indexOf('/');
  if (slashIndex > 0) {
    const majorPart = rest.slice(0, slashIndex).trim();
    const target = rest.slice(slashIndex + 1).trim();
    const major = sorted.find(
      (item) => normalizeNameForMatch(item.name) === normalizeNameForMatch(majorPart),
    );
    if (major && target) return { major, target };
  }

  // 4) 允许大类名内部空格差异
  for (const major of sorted) {
    const chars = [...major.name.replace(/\s+/g, '')].map((char) =>
      char.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
    );
    const pattern = new RegExp(
      `^\\s*${chars.join('\\s*')}\\s*(?:[>＞|｜/→\\-—:：]+\\s*)?(.*)$`,
    );
    const match = rest.match(pattern);
    if (match) {
      const target = (match[1] ?? '').trim();
      if (target) return { major, target };
    }
  }
  return null;
}

function parseCreateMarker(text: string): { isCreate: boolean; name: string } {
  const match = text.match(/(?:^|[\s,，;；])create\s*[:：]\s*(.+)$/i);
  if (!match) return { isCreate: false, name: '' };
  return { isCreate: true, name: normalizeCreateName(match[1] ?? '') };
}

function resolveSubject(raw: string): Subject | null {
  const value = cleanScalarValue(raw);
  if (!value) return null;
  if ((SUBJECTS as readonly string[]).includes(value)) return value as Subject;
  const stripped = stripAnyTrailingParenthetical(value);
  if ((SUBJECTS as readonly string[]).includes(stripped)) return stripped as Subject;
  return null;
}

function resolveQuestionType(subject: Subject, raw: string): string | null {
  const value = cleanScalarValue(raw);
  if (!value) return null;
  if (isValidQuestionType(subject, value)) return value;
  const stripped = stripAnyTrailingParenthetical(value);
  if (isValidQuestionType(subject, stripped)) return stripped;
  return null;
}

function resolveErrorType(raw: string): ErrorType | null {
  const value = cleanScalarValue(raw);
  if (!value) return null;
  if ((ERROR_TYPES as readonly string[]).includes(value)) return value as ErrorType;
  const stripped = stripAnyTrailingParenthetical(value);
  if ((ERROR_TYPES as readonly string[]).includes(stripped)) return stripped as ErrorType;
  return null;
}

function findMinorInMajor(
  major: MdImportTaxonomyMajor,
  name: string,
): MdImportTaxonomyMinor | null {
  const normalized = normalizeNameForMatch(name);
  if (!normalized) return null;
  return (
    major.minors.find((minor) => normalizeNameForMatch(minor.name) === normalized) ?? null
  );
}

function findMinorAcrossMajors(
  majors: readonly MdImportTaxonomyMajor[],
  name: string,
): { major: MdImportTaxonomyMajor; minor: MdImportTaxonomyMinor } | null {
  for (const major of majors) {
    const minor = findMinorInMajor(major, name);
    if (minor) return { major, minor };
  }
  return null;
}

/**
 * 解析「从 Markdown 模板导入错题」的 Markdown。
 * 解析器不直接写入数据；返回的字段供导入对话框预览、确认 create 细类后填入表单。
 */
export function parseQuestionImportMarkdown(
  rawMarkdown: string,
  taxonomy?: MdImportTaxonomy | null,
): MdImportParseResult {
  const result = createEmptyResult();
  const normalized = unwrapOuterFence((rawMarkdown ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'));
  if (!normalized.trim()) {
    result.errors.push('Markdown 内容为空，请先粘贴 AI 生成的错题 Markdown');
    return result;
  }

  const { body, metaLines: frontmatterLines } = extractFrontmatter(normalized);
  const sections = splitSections(body);
  const recognizedKeys = Object.keys(sections);
  if (recognizedKeys.length === 0) {
    result.errors.push(
      '未识别到标准章节：请按模板使用 ## 基本信息 / ## 题干 / ## 关键思路 / ## 标准答案 / ## 知识点',
    );
    return result;
  }

  // ── 基本信息 ─────────────────────────────────────────────────────────────
  const metaLines = [...frontmatterLines, ...(sections.meta ?? [])];
  const inlineTagLines: string[] = [];
  let rawSubject = '';
  let rawQuestionType = '';
  let rawErrorType = '';
  let metaErrorNote = '';
  let metaSource = '';
  let rawMastery = '';

  for (const rawLine of metaLines) {
    const cleaned = cleanTagLine(rawLine);
    if (!cleaned) continue;
    const entry = parseMetadataEntry(rawLine);
    const mapped = entry ? META_KEY_MAP[entry.key] : undefined;
    if (mapped) {
      const value = entry?.value ?? '';
      if (mapped === 'subject' && value) rawSubject = value;
      else if (mapped === 'question_type' && value) rawQuestionType = value;
      else if (mapped === 'error_type' && value) rawErrorType = value;
      else if (mapped === 'error_note' && value) metaErrorNote = value;
      else if (mapped === 'source' && value) metaSource = value;
      else if (mapped === 'mastery' && value) rawMastery = value;
      else if (mapped === 'tags' && value) {
        inlineTagLines.push(
          ...value
            .split(/[;；]/)
            .map((part) => part.trim())
            .filter(Boolean),
        );
      }
      continue;
    }
    if (looksLikeTagLine(cleaned)) inlineTagLines.push(cleaned);
  }

  result.raw_subject = cleanScalarValue(rawSubject);
  const subject = resolveSubject(rawSubject);
  result.subject = subject;
  if (!result.raw_subject) {
    result.errors.push('缺少必填字段「科目」');
  } else if (!subject) {
    result.errors.push(`科目「${result.raw_subject}」不在固定枚举中（可选：${SUBJECTS.join(' / ')}）`);
  }

  result.raw_question_type = cleanScalarValue(rawQuestionType);
  let questionType = '';
  if (!result.raw_question_type) {
    result.errors.push('缺少必填字段「题型」');
  } else if (subject) {
    const resolvedType = resolveQuestionType(subject, result.raw_question_type);
    if (resolvedType) {
      questionType = resolvedType;
    } else {
      result.errors.push(
        `题型「${result.raw_question_type}」与科目「${subject}」不匹配（${subject} 可选：${QUESTION_TYPES[subject].join(' / ')}）`,
      );
    }
  }
  result.question_type = questionType;

  const rawError = cleanScalarValue(rawErrorType);
  if (rawError && !/^(未归类|无|留空|空|none|null|-|—)$/i.test(rawError)) {
    const resolvedError = resolveErrorType(rawError);
    if (resolvedError) {
      result.error_type = resolvedError;
    } else {
      result.warnings.push(
        `错因「${rawError}」不在固定枚举中，已留空（可选：${ERROR_TYPES.join(' / ')}）`,
      );
    }
  }

  if (rawMastery.trim() !== '') {
    const masteryValue = Number(cleanScalarValue(rawMastery));
    if (Number.isFinite(masteryValue) && masteryValue >= 0) {
      result.mastery_score = masteryValue;
    } else {
      result.warnings.push(`掌握度「${rawMastery}」不是有效的非负数字，已忽略`);
    }
  }

  // ── 题干 / 关键思路 / 标准答案（提取 ```svg 代码块到独立 SVG 字段） ──────
  const stem = extractSvgFromLines(trimSection(sections.stem));
  const keyIdea = extractSvgFromLines(trimSection(sections.key));
  const answer = extractSvgFromLines(trimSection(sections.answer));
  result.content_md = stem.md;
  result.content_svg = [stem.svg, extractSvgOnly(trimSection(sections.stemSvg))]
    .filter(Boolean)
    .join('\n');
  result.key_idea_md = keyIdea.md;
  result.key_idea_svg = [keyIdea.svg, extractSvgOnly(trimSection(sections.keySvg))]
    .filter(Boolean)
    .join('\n');
  result.standard_answer_md = answer.md;
  result.standard_answer_svg = [answer.svg, extractSvgOnly(trimSection(sections.answerSvg))]
    .filter(Boolean)
    .join('\n');
  result.error_note = trimSection(sections.errorNote).join('\n').trim() || metaErrorNote.trim();
  result.source = metaSource.trim();

  if (!Array.isArray(sections.stem) && !Array.isArray(sections.stemSvg)) {
    result.errors.push('缺少必填章节「## 题干」');
  } else if (!result.content_md && !result.content_svg) {
    result.errors.push('题干内容为空：题干 Markdown 或 SVG 至少提供一项');
  }

  // ── 知识点标签（匹配已有细类 / 收集 create 请求） ─────────────────────────
  const tagSectionLines = trimSection(sections.tags);
  const tagInputLines = [...inlineTagLines, ...tagSectionLines];
  const taxonomySubjects = taxonomy?.subjects ?? [];

  const matchedIds = new Set<number>();
  const createKeys = new Set<string>();
  const addMatchedTag = (
    matchedSubject: Subject,
    major: MdImportTaxonomyMajor,
    minor: MdImportTaxonomyMinor,
    sourceLine: string,
  ): void => {
    if (matchedIds.has(minor.id)) return;
    matchedIds.add(minor.id);
    result.matched_tags.push({
      minor_id: minor.id,
      minor_name: minor.name,
      major_id: major.id,
      major_name: major.name,
      subject: matchedSubject,
      source_line: sourceLine,
    });
  };
  const addCreateRequest = (
    createSubject: Subject,
    major: MdImportTaxonomyMajor,
    name: string,
    explicitCreate: boolean,
    sourceLine: string,
  ): void => {
    const key = `${createSubject}|${major.id}|${normalizeNameForMatch(name)}`;
    if (createKeys.has(key)) return;
    if (!name || name.length > 80) {
      result.ignored_tag_lines.push(sourceLine.trim());
      result.warnings.push(
        `细类名称「${name || '（空）'}」无效或超过 80 字，已忽略该行，请稍后手动选择细类`,
      );
      return;
    }
    createKeys.add(key);
    result.create_requests.push({
      key,
      subject: createSubject,
      major_id: major.id,
      major_name: major.name,
      name,
      explicit_create: explicitCreate,
      source_line: sourceLine.trim(),
    });
  };
  const addIgnoredTag = (sourceLine: string, reason: string): void => {
    result.ignored_tag_lines.push(sourceLine.trim());
    result.warnings.push(reason);
  };

  const parseSingleTag = (part: string, sourceLine: string): void => {
    const cleaned = cleanTagLine(part);
    if (!cleaned || cleaned.startsWith('```')) return;
    const subjectInfo = detectSubject(cleaned);
    if (!subjectInfo) {
      addIgnoredTag(sourceLine, `无法识别知识点所属科目：${sourceLine.trim()}`);
      return;
    }
    if (subject && subjectInfo.subject !== subject) {
      addIgnoredTag(
        sourceLine,
        `知识点所属科目「${subjectInfo.subject}」与题目科目「${subject}」不一致，已忽略：${sourceLine.trim()}`,
      );
      return;
    }
    const taxonomySubject = taxonomySubjects.find((item) => item.subject === subjectInfo.subject);
    const majors = taxonomySubject?.majors ?? [];
    if (majors.length === 0) {
      addIgnoredTag(sourceLine, `知识点体系未加载或缺少「${subjectInfo.subject}」分类，无法解析：${sourceLine.trim()}`);
      return;
    }

    const split = splitMajorAndTarget(subjectInfo.rest, majors);
    if (!split) {
      const fallback = findMinorAcrossMajors(majors, subjectInfo.rest);
      if (fallback) {
        addMatchedTag(subjectInfo.subject, fallback.major, fallback.minor, sourceLine);
        return;
      }
      addIgnoredTag(
        sourceLine,
        `无法识别知识点行的大类或细类（格式应为「科目 > 大类 > 细类」）：${sourceLine.trim()}`,
      );
      return;
    }

    const { major, target } = split;
    const createMarker = parseCreateMarker(target);
    if (createMarker.isCreate) {
      if (!createMarker.name) {
        addIgnoredTag(sourceLine, `create： 后缺少细类名称：${sourceLine.trim()}`);
        return;
      }
      const existingSameName = findMinorInMajor(major, createMarker.name);
      if (existingSameName) {
        addMatchedTag(subjectInfo.subject, major, existingSameName, sourceLine);
        result.warnings.push(
          `细类「${existingSameName.name}」已存在于「${major.name}」下，已直接匹配（无需 create：）`,
        );
        return;
      }
      addCreateRequest(subjectInfo.subject, major, createMarker.name, true, sourceLine);
      return;
    }

    const targetRaw = target.trim();
    let existing = findMinorInMajor(major, targetRaw);
    let existingName = targetRaw;
    if (!existing) {
      const stripped = stripGenericParenthetical(targetRaw);
      if (stripped !== targetRaw) {
        existing = findMinorInMajor(major, stripped);
        existingName = stripped;
      }
    }
    if (existing) {
      addMatchedTag(subjectInfo.subject, major, existing, sourceLine);
      return;
    }

    // 同科目其他大类下的同名细类（AI 写错大类时自动归位并提示）
    const other = findMinorAcrossMajors(
      majors.filter((item) => item.id !== major.id),
      existingName,
    );
    if (other) {
      addMatchedTag(subjectInfo.subject, other.major, other.minor, sourceLine);
      result.warnings.push(
        `知识点「${other.minor.name}」属于「${other.major.name}」而非「${major.name}」，已自动归位`,
      );
      return;
    }

    // 未匹配已有细类且未写 create： → 作为默认留空手动选择的创建请求提示用户
    const proposedName = stripGenericParenthetical(existingName) || existingName;
    addCreateRequest(subjectInfo.subject, major, proposedName, false, sourceLine);
  };

  const hasTagInput = tagInputLines.length > 0;
  if (hasTagInput) {
    for (const rawLine of tagInputLines) {
      const trimmed = rawLine.trim();
      if (!trimmed) continue;
      const parts = trimmed
        .split(/[;；]/)
        .map((part) => part.trim())
        .filter(Boolean);
      for (const part of parts) parseSingleTag(part, rawLine);
    }
  } else if (Array.isArray(sections.tags)) {
    result.warnings.push('「## 知识点」章节为空，导入后请手动选择知识点细类');
  } else {
    result.warnings.push('未找到「## 知识点」章节，导入后请手动选择知识点细类');
  }

  result.errors = [...new Set(result.errors)];
  result.warnings = [...new Set(result.warnings)];
  result.ok = result.errors.length === 0;
  return result;
}

/** 把解析结果 + 已确认创建的细类 ID 转成填入表单的载荷 */
export function buildMdImportApplyPayload(
  result: MdImportParseResult,
  createdMinorIds: readonly number[] = [],
): MdImportApplyPayload {
  const minorIds = [
    ...new Set([...result.matched_tags.map((tag) => tag.minor_id), ...createdMinorIds]),
  ];
  return {
    subject: result.subject,
    question_type: result.question_type,
    content_md: result.content_md,
    content_svg: result.content_svg,
    key_idea_md: result.key_idea_md,
    key_idea_svg: result.key_idea_svg,
    standard_answer_md: result.standard_answer_md,
    standard_answer_svg: result.standard_answer_svg,
    error_type: result.error_type ?? '',
    error_note: result.error_note,
    source: result.source,
    ...(typeof result.mastery_score === 'number' ? { mastery_score: result.mastery_score } : {}),
    minor_ids: minorIds,
  };
}
