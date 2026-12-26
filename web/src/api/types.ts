import type {
  AssetKind,
  ErrorType,
  HelpActionType,
  HelpRequestStatus,
  MinorCreatedBy,
  Subject,
  TagApprovalStatus,
} from '@shared/constants';

export type MasteryOp = 'any' | 'eq' | 'lt' | 'lte' | 'gt' | 'gte' | 'range';

export type QuestionOrderField = 'created_at' | 'updated_at' | 'mastery_score' | 'last_practiced_at';

export interface QuestionImageRef {
  asset_id: string;
  alt?: string;
  width?: number;
  height?: number;
}

export interface DraftPageRef {
  page_index: number;
  json_asset_id: string | null;
  png_asset_id: string | null;
}

export interface QuestionTag {
  major_id: number;
  major_name: string;
  book_label: string;
  subject: Subject;
  minor_id: number;
  minor_name: string;
}

export interface AttemptLog {
  id: string;
  question_id: string;
  button_history: string[];
  annotation_json_asset_id: string | null;
  annotation_png_asset_id: string | null;
  draft_pages: DraftPageRef[];
  ai_reply_md: string | null;
  suggested_error_type: ErrorType | null;
  score_delta: number;
  applied_score_delta: number;
  created_at: string;
}

export interface QuestionSummary {
  id: string;
  subject: Subject;
  question_type: string;
  content_md: string;
  content_svg: string | null;
  content_images: QuestionImageRef[];
  error_type: ErrorType | null;
  error_note: string | null;
  source: string | null;
  mastery_score: number;
  attempt_count: number;
  last_practiced_at: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  has_image: boolean;
  has_svg: boolean;
  tags: QuestionTag[];
}

export interface QuestionDetail extends QuestionSummary {
  key_idea_md: string | null;
  key_idea_svg: string | null;
  standard_answer_md: string | null;
  standard_answer_svg: string | null;
  answer_images: QuestionImageRef[];
  attempt_logs: AttemptLog[];
}

export interface QuestionSearchResult {
  items: QuestionSummary[];
  total: number;
  limit: number;
  offset: number;
}

export interface QuestionFilters {
  q?: string;
  subject?: Subject;
  question_type?: string;
  error_type?: ErrorType;
  major_ids?: number[];
  minor_ids?: number[];
  mastery_min?: number;
  mastery_max?: number;
  mastery_lt?: number;
  mastery_gt?: number;
  has_image?: boolean;
  has_svg?: boolean;
  created_from?: string;
  created_to?: string;
  order_by?: QuestionOrderField;
  order?: 'asc' | 'desc';
  limit?: number;
  offset?: number;
  deleted?: boolean;
}

export interface SearchFormState {
  q: string;
  subject: Subject | '';
  question_type: string;
  error_type: ErrorType | '';
  major_ids: number[];
  minor_ids: number[];
  masteryOp: MasteryOp;
  masteryValue: number | null;
  masteryValue2: number | null;
  has_image: '' | 'yes' | 'no';
  has_svg: '' | 'yes' | 'no';
  created_from: string;
  created_to: string;
  order_by: '' | QuestionOrderField;
  order: 'asc' | 'desc';
}

export interface QuestionWritePayload {
  subject: Subject;
  question_type: string;
  content_md?: string;
  content_svg?: string | null;
  content_images?: QuestionImageRef[];
  error_type?: ErrorType | null;
  error_note?: string | null;
  key_idea_md?: string | null;
  key_idea_svg?: string | null;
  standard_answer_md?: string | null;
  standard_answer_svg?: string | null;
  answer_images?: QuestionImageRef[];
  source?: string | null;
  mastery_score?: number;
  minor_ids?: number[];
}

export type QuestionUpdatePayload = Partial<QuestionWritePayload>;

export interface MinorCategoryView {
  id: number;
  major_id: number;
  name: string;
  created_by: MinorCreatedBy;
  created_at: string;
  question_count: number;
}

export interface MajorCategoryView {
  id: number;
  subject: Subject;
  book_label: string;
  name: string;
  sort_order: number;
  is_locked: number;
  minors: MinorCategoryView[];
}

export interface KnowledgeTagListing {
  subjects: Array<{ subject: Subject; majors: MajorCategoryView[] }>;
}

export interface PendingTagApproval {
  id: string;
  subject: Subject;
  major_id: number;
  major_name: string;
  book_label: string;
  proposed_name: string;
  reason: string | null;
  status: TagApprovalStatus;
  created_at: string;
  resolved_at: string | null;
  resolved_minor_id: number | null;
}

export interface AssetMeta {
  id: string;
  kind: AssetKind;
  mime_type: string;
  sha256: string;
  size_bytes: number;
  filename: string | null;
  created_at: string;
  deduplicated?: boolean;
}

export interface AssetUploadInput {
  kind: AssetKind;
  mime_type?: string;
  data_base64: string;
  filename?: string;
}

export interface BackupInfo {
  filename: string;
  size_bytes: number;
  created_at: string;
}

export interface BackupListResponse {
  backups: BackupInfo[];
  retention: number;
}

export interface RestoreBackupResponse {
  restored: string;
  safety_backup: string;
  backups: BackupInfo[];
}

export interface PurgeResult {
  purged_questions: number;
  deleted_assets: number;
  freed_bytes: number;
}

export interface AssetGcResult {
  deleted_assets: number;
  freed_bytes: number;
}

export interface VacuumResult {
  size_before_bytes: number;
  size_after_bytes: number;
}

export interface AiRequestRecord {
  id: string;
  question_id: string;
  action_type: HelpActionType;
  status: HelpRequestStatus;
  user_note: string | null;
  annotation_png_asset_id: string | null;
  annotation_json_asset_id: string | null;
  draft_png_asset_ids: string[];
  draft_pages: DraftPageRef[];
  ai_reply_md: string | null;
  suggested_error_type: ErrorType | null;
  suggested_score_delta: number | null;
  attempt_log_id: string | null;
  created_at: string;
  updated_at: string;
  answered_at: string | null;
}

export interface AiRequestListItem extends AiRequestRecord {
  question_subject: Subject | null;
  question_type: string | null;
  question_preview: string;
  question_deleted_at: string | null;
  image_count: number;
}

export interface AiRequestListResponse {
  items: AiRequestListItem[];
  count: number;
}

export interface CreateAiRequestInput {
  question_id: string;
  action_type: HelpActionType;
  user_note?: string | null;
  annotation_png_asset_id?: string | null;
  annotation_json_asset_id?: string | null;
  draft_png_asset_ids?: string[];
  draft_pages?: DraftPageRef[];
}

export interface SubmitReplyResult {
  request: AiRequestRecord;
  attempt_log: AttemptLog | null;
  applied_score_delta: number | null;
  score_delta: number | null;
  hint_used: boolean;
  rule_adjusted: boolean;
  mastery_score: number | null;
  attempt_count: number | null;
  question_id: string;
}

export interface PendingApprovalsResponse {
  items: PendingTagApproval[];
  count: number;
}

export interface CreateMinorResponse {
  created: boolean;
  pending: boolean;
  minor?: MinorCategoryView;
  approval?: PendingTagApproval;
  already_pending?: boolean;
}

export interface MergeMinorResponse {
  source_id: number;
  target_id: number;
  merged_links: number;
  removed_source_links: number;
  target: MinorCategoryView;
}

export interface ApproveMinorResponse {
  approval: PendingTagApproval;
  minor: MinorCategoryView;
  created_minor: boolean;
}

export type McpSetupTarget = 'generic' | 'vscode' | 'commandcode' | 'opencode';

export interface MdImportSkillResponse {
  filename: string;
  content: string;
}

export interface McpSetupPrompts {
  generic: string;
  vscode: string;
  commandcode: string;
  opencode: string;
}

export interface McpClientBundle {
  endpoint: string;
  token: string;
  web_url: string;
  mcp_manage_url: string;
  skill_url: string;
  skill_source_path: string;
  setup_prompts: Record<McpSetupTarget, string>;
  vscode_portable: Record<string, unknown>;
  vscode_editor_managed: Record<string, unknown>;
  commandcode_config: Record<string, unknown>;
  commandcode_cli: string;
  opencode_config: Record<string, unknown>;
  skill_paths: Record<string, string>;
  notes: string[];
}

export interface AppInfo {
  name: string;
  version: string;
  host: string;
  port: number;
  mcp_endpoint: string;
  mcp_protocol_versions: { modern: string[]; legacy: string[] };
  data_dir: string;
  db_path: string;
  backups_dir: string;
  backup_retention: number;
  started_at: string;
}

export interface BusEvent<P = unknown> {
  type: string;
  payload: P;
  ts: string;
}

export interface StatsSubjectRow {
  subject: Subject;
  question_count: number;
  avg_mastery: number;
  low_mastery_count: number;
}

export interface StatsResponse {
  scope: { subject: Subject | null };
  threshold: { low_mastery_below: number };
  overall: {
    total_questions: number;
    deleted_questions: number;
    avg_mastery: number;
    total_attempts: number;
    total_attempt_logs: number;
    zero_mastery_count: number;
    low_mastery_count: number;
  };
  by_subject: StatsSubjectRow[];
  by_error_type: Array<{ error_type: string | null; count: number }>;
  by_mastery: Array<{ mastery_score: number; count: number }>;
  by_major: Array<{
    major_id: number;
    subject: Subject;
    major_name: string;
    book_label: string;
    question_count: number;
    avg_mastery: number;
    low_mastery_count: number;
  }>;
  by_minor: Array<{
    minor_id: number;
    minor_name: string;
    major_id: number;
    major_name: string;
    subject: Subject;
    book_label: string;
    question_count: number;
    avg_mastery: number;
    low_mastery_count: number;
  }>;
}
