export const SUBJECTS = ['语文', '数学', '英语', '物理', '化学', '生物'] as const;

export type Subject = (typeof SUBJECTS)[number];

export const QUESTION_TYPES = {
  语文: ['古诗默写', '文言文阅读理解', '语言文字运用', '实用类阅读', '文学类阅读', '诗歌鉴赏', '作文'],
  数学: ['单选题', '多选题', '填空题', '解答题'],
  英语: ['阅读理解', '七选五', '完形填空', '语法填空', '小作文', '读后续写'],
  物理: ['单选题', '多选题', '实验题', '解答题'],
  化学: ['单选题', '工艺流程', '有机合成', '数据分析', '实验操作'],
  生物: ['单选题', '解答题'],
} as const satisfies Record<Subject, readonly string[]>;

export type QuestionType = (typeof QUESTION_TYPES)[Subject][number];

export function isValidQuestionType(subject: Subject, questionType: string): boolean {
  return (QUESTION_TYPES[subject] as readonly string[]).includes(questionType);
}

export const ERROR_TYPES = [
  '意外',
  '完全不懂思路',
  '卡在某个关键步骤上',
  '时间',
  '没错但是有更好的解法',
] as const;

export type ErrorType = (typeof ERROR_TYPES)[number];

export const ASSET_KINDS = [
  'question_image',
  'answer_image',
  'annotation_png',
  'annotation_json',
  'draft_png',
  'draft_json',
] as const;

export type AssetKind = (typeof ASSET_KINDS)[number];

export const HELP_ACTION_TYPES = ['no_idea', 'stuck', 'submit'] as const;

export type HelpActionType = (typeof HELP_ACTION_TYPES)[number];

export const HELP_REQUEST_STATUSES = ['pending', 'processing', 'answered', 'expired', 'cancelled'] as const;

export type HelpRequestStatus = (typeof HELP_REQUEST_STATUSES)[number];

export const TAG_APPROVAL_STATUSES = ['pending', 'approved', 'rejected'] as const;

export type TagApprovalStatus = (typeof TAG_APPROVAL_STATUSES)[number];

export const MINOR_CREATED_BY = ['seed', 'user', 'ai_approved'] as const;

export type MinorCreatedBy = (typeof MINOR_CREATED_BY)[number];

/** 掌握度增量只允许 +1.0 / +0.5 / +0.0 */
export const SCORE_DELTAS = [0, 0.5, 1.0] as const;

export type ScoreDelta = (typeof SCORE_DELTAS)[number];

/** 前端页面标识（供 ui_navigate / SSE 事件使用） */
export const UI_PAGES = ['manage', 'browse', 'practice', 'compose', 'recycle', 'tags', 'data', 'mcp'] as const;

export type UiPage = (typeof UI_PAGES)[number];
