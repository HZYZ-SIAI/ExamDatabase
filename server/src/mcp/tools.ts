import {
  ASSET_KINDS,
  ERROR_TYPES,
  QUESTION_TYPES,
  SCORE_DELTAS,
  SUBJECTS,
  UI_PAGES,
} from '../../../shared/constants.ts';
import { APP_NAME, APP_VERSION } from '../../../shared/version.ts';
import { badRequest } from '../errors.ts';
import type { AppRuntime } from '../runtime.ts';
import type { HelpRequestRich } from '../services/ai-requests.ts';
import { uploadAsset } from '../services/assets.ts';
import {
  QUESTION_ORDER_FIELDS,
  createQuestion,
  getQuestion,
  normalizeQuestionFilters,
  searchQuestions,
  softDeleteQuestion,
  updateQuestion,
} from '../services/questions.ts';
import { listKnowledgeTags, proposeNewMinorTag, requestMinorTag } from '../services/knowledge-tags.ts';
import { getStats } from '../services/stats.ts';
import {
  ensureRecord,
  invalidArgument,
  readBoolean,
  readEnum,
  readString,
  readStringArray,
} from '../util/validate.ts';

export type ToolContentBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string };

export interface ToolResult {
  content: ToolContentBlock[];
  structuredContent?: unknown;
  isError?: boolean;
}

export interface ToolCallContext {
  runtime: AppRuntime;
  signal: AbortSignal;
}

export interface McpToolDefinition {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: Record<string, unknown>;
  handler: (ctx: ToolCallContext, args: Record<string, unknown>) => Promise<ToolResult> | ToolResult;
}

export const MCP_SERVER_INSTRUCTIONS = [
  'MistakeBook 是个人高考全科错题数据库（语文/数学/英语/物理/化学/生物）。',
  '核心铁律：录题或打标签前必须先调用 list_knowledge_tags(subject) 优先匹配已有「大类—细类」；大类锁定不可增删改；严禁自创同义细类；确需新增细类必须先向用户说明理由并征得明确同意，才能调用 create_minor_tag(..., approved_by_user: true)，否则只进入待确认队列。',
  '三按钮渐进求助：no_idea 只给破题方向与模型/公式线索，严禁泄露标准答案与完整推导；stuck 必须先观察批注图与草稿纸图，指出哪几步做对、哪一步卡住或偏离，再只提示下一步；submit 逐项核对过程与答案，五选一归类错因，按「完全做对 +1.0 / 半对或点拨后做对 +0.5 / 其他 0」给出 suggested_score_delta，并调用 submit_help_reply 回写留档。',
  '安全边界：删除错题只用 soft_delete_question；数学/物理矢量图形优先用规范 <svg viewBox="..."> 源码；化学方程式用 $\\ce{...}$、单位用 $\\pu{...}$；图片先 upload_asset_base64 拿 asset_id 再引用。',
  '详细规则见配套技能 skills/mistake-book/SKILL.md。',
].join('\n');

const ALL_QUESTION_TYPES = [
  ...new Set(SUBJECTS.flatMap((subject) => [...QUESTION_TYPES[subject]])),
];

const FILTER_PROPERTIES: Record<string, unknown> = {
  q: { type: 'string', description: '全文搜索词；≥3 字走 FTS5 trigram，1–2 字回退 LIKE 子串匹配' },
  subject: { type: 'string', enum: [...SUBJECTS], description: '科目' },
  question_type: { type: 'string', enum: ALL_QUESTION_TYPES, description: '题型（必须与 subject 的题型枚举联动）' },
  error_type: {
    type: 'string',
    enum: [...ERROR_TYPES],
    description: '错因（五选一）；可一键筛出「没错但是有更好的解法」',
  },
  major_ids: {
    type: 'array',
    items: { type: 'integer' },
    description: '知识点大类 ID 多选（来自 list_knowledge_tags）',
  },
  minor_ids: {
    type: 'array',
    items: { type: 'integer' },
    description: '知识点细类 ID 多选（来自 list_knowledge_tags）',
  },
  mastery_min: { type: 'number', description: '掌握度下限（>=，含边界）' },
  mastery_max: { type: 'number', description: '掌握度上限（<=，含边界）；=0 可传 mastery_min=0 且 mastery_max=0' },
  mastery_lt: { type: 'number', description: '掌握度严格小于（<），如 <1.5 传 mastery_lt: 1.5' },
  mastery_gt: { type: 'number', description: '掌握度严格大于（>）' },
  has_image: { type: 'boolean', description: '是否含位图（true 仅含图题；false 仅不含图题）' },
  has_svg: { type: 'boolean', description: '是否含 SVG（题干 / 关键思路 / 标准答案任一）' },
  created_from: { type: 'string', description: '创建时间下界（ISO 时间或 YYYY-MM-DD，含边界）' },
  created_to: { type: 'string', description: '创建时间上界（ISO 时间或 YYYY-MM-DD，含边界）' },
  order_by: {
    type: 'string',
    enum: [...QUESTION_ORDER_FIELDS],
    description: '排序字段；未指定时：有关键词按 bm25 相关度，否则按 created_at 倒序',
  },
  order: { type: 'string', enum: ['asc', 'desc'], description: '排序方向' },
  limit: { type: 'integer', minimum: 1, maximum: 200, description: '返回条数（默认 20，最大 200）' },
  offset: { type: 'integer', minimum: 0, description: '偏移量（默认 0）' },
};

const IMAGE_REF_SCHEMA = {
  type: 'object',
  properties: {
    asset_id: { type: 'string', description: 'assets 表中的资源 ID（来自 upload_asset_base64）' },
    alt: { type: 'string', description: '替代文本' },
    width: { type: 'number', description: '显示宽度（像素）' },
    height: { type: 'number', description: '显示高度（像素）' },
  },
  required: ['asset_id'],
  additionalProperties: false,
};

const QUESTION_WRITE_PROPERTIES: Record<string, unknown> = {
  subject: { type: 'string', enum: [...SUBJECTS], description: '科目' },
  question_type: { type: 'string', enum: ALL_QUESTION_TYPES, description: '题型（必须属于 subject 的合法题型）' },
  content_md: {
    type: 'string',
    description: '题干 Markdown；公式用 $...$ / $$...$$，化学方程式用 $\\ce{...}$，单位用 $\\pu{...}$',
  },
  content_svg: {
    type: ['string', 'null'],
    description: '题干矢量图形源码，数学/物理优先使用规范 <svg viewBox="...">...</svg>（不含 script/事件属性）',
  },
  content_images: {
    type: 'array',
    items: IMAGE_REF_SCHEMA,
    description: '题干图片引用（asset_id 需先 upload_asset_base64，kind=question_image）',
  },
  error_type: {
    type: ['string', 'null'],
    enum: [...ERROR_TYPES, null],
    description: '错因（五选一）；传 null 可清空',
  },
  error_note: { type: ['string', 'null'], description: '错因补充说明' },
  key_idea_md: { type: ['string', 'null'], description: '关键思路 Markdown' },
  key_idea_svg: { type: ['string', 'null'], description: '关键思路 SVG 源码' },
  standard_answer_md: { type: ['string', 'null'], description: '标准答案 Markdown' },
  standard_answer_svg: { type: ['string', 'null'], description: '标准答案 SVG 源码' },
  answer_images: {
    type: 'array',
    items: IMAGE_REF_SCHEMA,
    description: '答案图片引用（asset_id 需先 upload_asset_base64，kind=answer_image）',
  },
  source: { type: ['string', 'null'], description: '来源（试卷 / 教材 / 考试日期等）' },
  mastery_score: { type: 'number', description: '掌握度分值（新建默认 0；手动修改亦可通过 update_question）' },
  minor_ids: {
    type: 'array',
    items: { type: 'integer' },
    description: '知识点细类 ID 数组（必须来自 list_knowledge_tags(subject) 的已有细类，禁止自造）',
  },
};

const OBJECT_EMPTY_SCHEMA = { type: 'object', properties: {}, additionalProperties: false };

function jsonBlock(value: unknown): ToolContentBlock {
  return { type: 'text', text: JSON.stringify(value, null, 2) };
}

function ok(value: unknown): ToolResult {
  return { content: [jsonBlock(value)], structuredContent: value };
}

function requireId(args: Record<string, unknown>, key = 'id'): string {
  return readString(args, key, { required: true, allowEmpty: false, maxLength: 100, trim: true })!;
}

function assertActiveQuestions(ctx: ToolCallContext, rawIds: string[]): string[] {
  const ids = [...new Set(rawIds.map((id) => id.trim()))];
  if (ids.length === 0) throw invalidArgument('question_ids 不能为空');
  if (ids.some((id) => id.length === 0)) throw invalidArgument('question_ids 不能包含空字符串');
  const db = ctx.runtime.dbHandle.get();
  const placeholders = ids.map(() => '?').join(',');
  const rows = db
    .prepare(`SELECT id, deleted_at FROM questions WHERE id IN (${placeholders})`)
    .all(...ids) as Array<{ id: string; deleted_at: string | null }>;
  const found = new Map(rows.map((row) => [row.id, row.deleted_at]));
  const missing = ids.filter((id) => !found.has(id));
  const deleted = ids.filter((id) => found.has(id) && found.get(id) !== null);
  if (missing.length > 0 || deleted.length > 0) {
    throw badRequest('question_ids 包含不存在或已删除的题目', 'INVALID_QUESTION_IDS', { missing, deleted });
  }
  return ids;
}

function requireQuestionIdsField(args: Record<string, unknown>): string[] {
  const ids = readStringArray(args, 'question_ids', { required: true, nonEmpty: true, maxItems: 200 })!;
  for (const id of ids) {
    if (id.trim() === '') throw invalidArgument('question_ids 不能包含空字符串');
  }
  return ids;
}

function broadcastUiResult(ctx: ToolCallContext, eventType: string, payload: Record<string, unknown>): ToolResult {
  const delivered = ctx.runtime.events.broadcast(eventType, payload);
  const value: Record<string, unknown> = {
    ok: true,
    delivered,
    event: eventType,
    payload,
  };
  if (delivered === 0) {
    value.note = '浏览器端尚未连接 SSE，指令未被接收；请先打开 MistakeBook 网页端后重试';
  }
  return ok(value);
}

function richHelpResult(rich: HelpRequestRich): ToolResult {
  const { image_contents, ...context } = rich;
  return {
    content: [
      jsonBlock(context),
      ...image_contents.map((image): ToolContentBlock => ({
        type: 'image',
        data: image.data_base64,
        mimeType: image.mime_type,
      })),
    ],
    structuredContent: context,
  };
}

export const MCP_TOOLS: McpToolDefinition[] = [
  {
    name: 'search_questions',
    title: '搜索 / 筛选错题',
    description:
      '按全文关键词与组合条件检索错题（FTS5 trigram + 短词 LIKE 回退）。支持科目、题型、知识点大类/细类多选、错因、掌握度区间、是否含图/SVG、创建时间区间、排序分页。列表结果不包含 assets.data。',
    inputSchema: {
      type: 'object',
      properties: FILTER_PROPERTIES,
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
    handler: (ctx, args) => ok(searchQuestions(ctx.runtime.dbHandle.get(), args)),
  },
  {
    name: 'get_question',
    title: '获取单题详情',
    description: '获取错题全部内容：Markdown、SVG 源码、图片资源 ID、知识点标签（大类—细类）与历次 attempt_logs 留档。',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: '题目 ID（UUID）' } },
      required: ['id'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
    handler: (ctx, args) => ok(getQuestion(ctx.runtime.dbHandle.get(), requireId(args))),
  },
  {
    name: 'get_stats',
    title: '薄弱点统计',
    description:
      '按科目 / 知识点大类 / 细类 / 错因 / 掌握度聚合统计（仅统计未删除题目）。by_major / by_minor 按 avg_mastery 升序排列，便于定位薄弱知识点。',
    inputSchema: {
      type: 'object',
      properties: { subject: { type: 'string', enum: [...SUBJECTS], description: '可选：限定科目' } },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
    handler: (ctx, args) => ok(getStats(ctx.runtime.dbHandle.get(), args)),
  },
  {
    name: 'create_question',
    title: '录入错题',
    description:
      '新建一道错题。必填 subject 与合法 question_type，且 content_md / content_svg / content_images 至少提供一项。打标签前必须先调用 list_knowledge_tags(subject)，minor_ids 只能使用已有细类 ID；严禁自创同义细类或新建大类。图片需先 upload_asset_base64 获取 asset_id；数学/物理矢量图形优先写规范 <svg viewBox="..."> 源码，化学方程式用 $\\ce{...}$。',
    inputSchema: {
      type: 'object',
      properties: QUESTION_WRITE_PROPERTIES,
      required: ['subject', 'question_type'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, openWorldHint: false },
    handler: (ctx, args) => {
      const question = createQuestion(ctx.runtime.dbHandle.get(), args);
      ctx.runtime.events.broadcast('data:changed', { entity: 'question', action: 'created', id: question.id });
      return ok(question);
    },
  },
  {
    name: 'update_question',
    title: '更新错题',
    description:
      '局部更新错题字段（仅提供需要修改的字段）。传 null 可清空可空字段；传 minor_ids 会整体替换题目标签（仍须只用已有细类 ID）。回收站中的题目需先恢复。可在题目详情页/批改确认卡中通过 mastery_score 手动调整掌握度。',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: '题目 ID' },
        ...QUESTION_WRITE_PROPERTIES,
      },
      required: ['id'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, openWorldHint: false },
    handler: (ctx, args) => {
      const input = ensureRecord(args);
      const id = requireId(input);
      const patch: Record<string, unknown> = { ...input };
      delete patch.id;
      const question = updateQuestion(ctx.runtime.dbHandle.get(), id, patch);
      ctx.runtime.events.broadcast('data:changed', { entity: 'question', action: 'updated', id: question.id });
      return ok(question);
    },
  },
  {
    name: 'soft_delete_question',
    title: '软删除错题（移入回收站）',
    description:
      '把错题移入回收站（仅设置 deleted_at）。这是唯一允许的删除方式：严禁物理删除，也没有物理硬删工具；用户可在回收站恢复或清空。',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: '题目 ID' } },
      required: ['id'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, openWorldHint: false },
    handler: (ctx, args) => {
      const question = softDeleteQuestion(ctx.runtime.dbHandle.get(), requireId(args));
      ctx.runtime.events.broadcast('data:changed', { entity: 'question', action: 'soft_deleted', id: question.id });
      return ok(question);
    },
  },
  {
    name: 'upload_asset_base64',
    title: '上传资源图片（Base64）',
    description:
      '把 Base64 图片 / JSON 资源存入 SQLite assets 表并按 (sha256, kind) 去重，返回 asset_id。kind 取值：question_image / answer_image / annotation_png / annotation_json / draft_png / draft_json。支持 data:<mime>;base64,... 形式；单资源上限 20 MiB。页面展示请用 GET /api/assets/:id，不要内联 data。',
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: [...ASSET_KINDS], description: '资源类型' },
        mime_type: { type: 'string', description: 'MIME 类型（如 image/png、image/webp、application/json）；若 data_base64 是 data URL 可省略' },
        data_base64: { type: 'string', description: 'Base64 编码内容（可带 data URL 前缀）' },
        filename: { type: 'string', description: '可选文件名' },
      },
      required: ['kind', 'data_base64'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, openWorldHint: false },
    handler: (ctx, args) => ok(uploadAsset(ctx.runtime.dbHandle.get(), args)),
  },
  {
    name: 'list_knowledge_tags',
    title: '列出知识点体系',
    description:
      '列出六科「大类（锁定，is_locked=1）— 细类」两级知识体系与题目计数。录题 / 打标签前必须先调用本工具并按 subject 优先匹配已有大类与细类；大类不可新增/修改/删除；细类是唯一允许扩展的层级。',
    inputSchema: {
      type: 'object',
      properties: { subject: { type: 'string', enum: [...SUBJECTS], description: '科目（强烈建议传入）' } },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
    handler: (ctx, args) => {
      const subject = readString(args, 'subject', { maxLength: 20, trim: true });
      return ok(listKnowledgeTags(ctx.runtime.dbHandle.get(), subject));
    },
  },
  {
    name: 'propose_new_minor_tag',
    title: '申请新增细类（待用户确认）',
    description:
      '当 list_knowledge_tags 确无匹配细类时，用它把新建申请（subject、major_id、proposed_name、reason）写入 pending_tag_approvals 队列，前端会弹出确认卡。调用前必须先向用户说明理由并征得明确同意。禁止用它申请新增/修改大类。',
    inputSchema: {
      type: 'object',
      properties: {
        subject: { type: 'string', enum: [...SUBJECTS], description: '科目' },
        major_id: { type: 'integer', description: '所属大类 ID（必须来自 list_knowledge_tags，且属于 subject）' },
        proposed_name: { type: 'string', description: '拟新增细类名称（不得与已有细类同义）' },
        reason: { type: 'string', description: '为什么现有细类不适用、必须新增的理由' },
      },
      required: ['subject', 'major_id', 'proposed_name', 'reason'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, openWorldHint: false },
    handler: (ctx, args) => {
      const result = proposeNewMinorTag(ctx.runtime.dbHandle.get(), args);
      if (!result.already_pending) {
        ctx.runtime.events.broadcast('tags:pending', { action: 'created', approval: result.approval });
      }
      return ok(result);
    },
  },
  {
    name: 'create_minor_tag',
    title: '新建细类（需用户明确授权）',
    description:
      '在指定大类下新建细类。服务端强校验 approved_by_user === true：只有用户明确同意后才能传 true；若未授权（省略或 false），不会直接建表项，而是写入 pending_tag_approvals 并推送前端确认卡。禁止新建大类；已有同名细类会返回冲突（请改用已有细类）。',
    inputSchema: {
      type: 'object',
      properties: {
        major_id: { type: 'integer', description: '所属大类 ID（必须来自 list_knowledge_tags）' },
        name: { type: 'string', description: '新细类名称（先确认与已有细类不重名、不同义）' },
        approved_by_user: {
          type: 'boolean',
          default: false,
          description: '必须严格为 true 才会直接建细类；仅在已向用户说明并获得明确允许后使用',
        },
      },
      required: ['major_id', 'name'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, openWorldHint: false },
    handler: (ctx, args) => {
      const result = requestMinorTag(ctx.runtime.dbHandle.get(), args, { createdBy: 'ai_approved' });
      if (result.created) {
        ctx.runtime.events.broadcast('tags:updated', { action: 'created', minor: result.minor });
        if (result.approval) {
          ctx.runtime.events.broadcast('tags:pending', { action: 'approved', approval: result.approval });
        }
      } else if (!result.already_pending) {
        ctx.runtime.events.broadcast('tags:pending', { action: 'created', approval: result.approval });
      }
      return ok(result);
    },
  },
  {
    name: 'ui_navigate',
    title: '页面控制：切换页面',
    description:
      '通过 SSE 实时指令让已打开的 MistakeBook 网页切换页面：manage（搜索筛选与管理）、browse（浏览题目）、practice（做题模式）、compose（组卷导出）、recycle（回收站）、tags（知识点管理）、data（数据管理）、mcp（MCP 管理与 Setup Prompt）。可附带 question_id 让浏览页直接打开对应题目。',
    inputSchema: {
      type: 'object',
      properties: {
        page: { type: 'string', enum: [...UI_PAGES], description: '目标页面标识' },
        question_id: { type: 'string', description: '可选：同时打开该题目' },
      },
      required: ['page'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
    handler: (ctx, args) => {
      const page = readEnum(args, 'page', UI_PAGES, { required: true })!;
      const questionId = readString(args, 'question_id', { allowEmpty: false, maxLength: 100, trim: true });
      if (questionId) assertActiveQuestions(ctx, [questionId]);
      return broadcastUiResult(ctx, 'ui:navigate', { page, question_id: questionId ?? null });
    },
  },
  {
    name: 'ui_apply_filters',
    title: '页面控制：填入搜索与筛选条件',
    description:
      '把一组搜索词与筛选条件实时推送到网页端的搜索/管理页（参数与 search_questions 完全一致，会被规范化校验）。',
    inputSchema: {
      type: 'object',
      properties: FILTER_PROPERTIES,
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
    handler: (ctx, args) => {
      const filters = normalizeQuestionFilters(args);
      return broadcastUiResult(ctx, 'ui:apply-filters', { filters });
    },
  },
  {
    name: 'ui_load_practice_queue',
    title: '页面控制：载入做题队列',
    description: '把指定题目列表送入网页端做题模式（按给定顺序建立练习队列），并切换/打开做题页。',
    inputSchema: {
      type: 'object',
      properties: {
        question_ids: {
          type: 'array',
          items: { type: 'string' },
          minItems: 1,
          description: '题目 ID 列表（必须存在且未删除）',
        },
      },
      required: ['question_ids'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
    handler: (ctx, args) => {
      const ids = assertActiveQuestions(ctx, requireQuestionIdsField(args));
      return broadcastUiResult(ctx, 'ui:load-practice-queue', { question_ids: ids });
    },
  },
  {
    name: 'ui_open_question',
    title: '页面控制：打开题目并控制展开',
    description:
      '让网页端打开指定题目（浏览模式），可选控制「关键思路」「标准答案」的展开 / 收起（true 展开，false 收起，不传保持现状）。',
    inputSchema: {
      type: 'object',
      properties: {
        question_id: { type: 'string', description: '题目 ID' },
        expand_key_idea: { type: 'boolean', description: '是否展开关键思路' },
        expand_standard_answer: { type: 'boolean', description: '是否展开标准答案' },
      },
      required: ['question_id'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
    handler: (ctx, args) => {
      const questionId = requireId(args, 'question_id');
      assertActiveQuestions(ctx, [questionId]);
      const expandKeyIdea = readBoolean(args, 'expand_key_idea') ?? null;
      const expandStandardAnswer = readBoolean(args, 'expand_standard_answer') ?? null;
      return broadcastUiResult(ctx, 'ui:open-question', {
        question_id: questionId,
        expand_key_idea: expandKeyIdea,
        expand_standard_answer: expandStandardAnswer,
      });
    },
  },
  {
    name: 'ui_trigger_export_view',
    title: '页面控制：送入组卷篮并打开导出预览',
    description: '把指定题目列表送入网页端「组卷篮」（按给定顺序），并切换到组卷与导出页。',
    inputSchema: {
      type: 'object',
      properties: {
        question_ids: {
          type: 'array',
          items: { type: 'string' },
          minItems: 1,
          description: '题目 ID 列表（必须存在且未删除）',
        },
      },
      required: ['question_ids'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
    handler: (ctx, args) => {
      const ids = assertActiveQuestions(ctx, requireQuestionIdsField(args));
      return broadcastUiResult(ctx, 'ui:trigger-export-view', { question_ids: ids });
    },
  },
  {
    name: 'wait_next_help_request',
    title: '通道 1（长轮询）：等待学生求助请求',
    description:
      '长轮询等待网页端学生点击「没思路 / 卡住了 / 提交」。默认最多等待 25 秒（timeout_sec 范围 0–300）。收到请求后立即认领（status: pending → processing），返回：请求信息、题目上下文、本次按钮历史，以及多模态图片 content blocks（题干叠加批注图 + 全部草稿纸页面 PNG，Base64）。返回后必须仔细观察图片并按三按钮策略调用 submit_help_reply 回写；超时返回 { timed_out: true, request: null }，可循环再次调用。',
    inputSchema: {
      type: 'object',
      properties: {
        timeout_sec: {
          type: 'number',
          minimum: 0,
          maximum: 300,
          default: 25,
          description: '等待秒数（0–300，默认 25；0 表示只立即检查一次）',
        },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, idempotentHint: false, openWorldHint: false },
    handler: async (ctx, args) => {
      let timeoutSec = 25;
      if (args.timeout_sec !== undefined && args.timeout_sec !== null) {
        const raw = args.timeout_sec;
        const numeric = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : Number.NaN;
        if (!Number.isFinite(numeric) || numeric < 0) throw invalidArgument('timeout_sec 必须是 0–300 的数字');
        timeoutSec = Math.min(numeric, 300);
      }
      const record = await ctx.runtime.aiRequests.waitNext(Math.round(timeoutSec * 1000), ctx.signal);
      if (!record) return ok({ timed_out: true, request: null });
      if (ctx.signal.aborted) {
        ctx.runtime.aiRequests.requeue(record.id);
        return ok({ timed_out: false, cancelled: true, request: null });
      }
      const rich = ctx.runtime.aiRequests.rich(record.id);
      return richHelpResult(rich);
    },
  },
  {
    name: 'list_pending_help_requests',
    title: '通道 2（定时 / 离线）：列出等待中的求助',
    description:
      '列出当前所有 status = pending 的求助请求（先来先服务）。用于定时任务 / 离线拉取：拿到 id 后调用 get_help_request 获取完整上下文与图片，再调用 submit_help_reply 回写。',
    inputSchema: OBJECT_EMPTY_SCHEMA,
    annotations: { readOnlyHint: true, openWorldHint: false },
    handler: (ctx) => {
      const items = ctx.runtime.aiRequests.list({ status: 'pending' });
      return ok({ items, count: items.length });
    },
  },
  {
    name: 'get_help_request',
    title: '获取求助请求详情与图片',
    description:
      '获取指定求助请求的完整上下文：题目全文（含 SVG/图片资源 ID/标准答案/知识点）、本次按钮历史与多模态 image content blocks（题干叠加批注图 + 所有非空草稿纸页面 PNG）。hint：no_idea 只给方向不泄露答案；stuck 必须先看批注与草稿图指出对错与卡点；submit 逐项核对并给出错因与掌握度增量建议。',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: '求助请求 ID' } },
      required: ['id'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
    handler: (ctx, args) => richHelpResult(ctx.runtime.aiRequests.rich(requireId(args))),
  },
  {
    name: 'submit_help_reply',
    title: '回写 AI 批改 / 提示回复',
    description:
      '把对求助请求的回复写回数据库：status → answered 并 SSE 推送网页端弹窗。当 action_type = submit 时，系统自动落一条不可覆写的 attempt_logs 留档（按钮历史、批注与草稿页、AI 点评、错因、分值）、更新题目 mastery_score / attempt_count / last_practiced_at / error_type。suggested_error_type 必须是五选一错因；suggested_score_delta 必须是 0 / 0.5 / 1（完全做对且未触发 no_idea/stuck 用 1.0；半对或经点拨后做对用 0.5；其他用 0；若本次触发过 no_idea/stuck 仍传 1.0，服务端会按规则钳制为实际生效 0.5）。',
    inputSchema: {
      type: 'object',
      properties: {
        request_id: { type: 'string', description: '求助请求 ID' },
        reply_md: { type: 'string', description: '回复内容 Markdown（公式用 $...$，化学用 $\\ce{...}$）' },
        suggested_error_type: {
          type: 'string',
          enum: [...ERROR_TYPES],
          description: '建议错因（五选一；submit 时强烈建议提供）',
        },
        suggested_score_delta: {
          type: 'number',
          enum: [...SCORE_DELTAS],
          description: '建议掌握度增量：1.0 / 0.5 / 0（submit 时强烈建议提供）',
        },
      },
      required: ['request_id', 'reply_md'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, openWorldHint: false },
    handler: (ctx, args) => ok(ctx.runtime.aiRequests.submitReply(args)),
  },
];

export const MCP_TOOL_BY_NAME = new Map(MCP_TOOLS.map((tool) => [tool.name, tool]));

export const SERVER_INFO = { name: APP_NAME, version: APP_VERSION };

export function listToolDefinitions(): Array<Record<string, unknown>> {
  return MCP_TOOLS.map((tool) => ({
    name: tool.name,
    title: tool.title,
    description: tool.description,
    inputSchema: tool.inputSchema,
    ...(tool.annotations ? { annotations: tool.annotations } : {}),
  }));
}

export function buildToolErrorResult(error: unknown): ToolResult {
  const code =
    typeof error === 'object' && error !== null && 'code' in error && typeof (error as { code?: unknown }).code === 'string'
      ? (error as { code: string }).code
      : 'TOOL_ERROR';
  const message = error instanceof Error ? error.message : String(error);
  return {
    content: [{ type: 'text', text: `错误[${code}]：${message}` }],
    isError: true,
  };
}
