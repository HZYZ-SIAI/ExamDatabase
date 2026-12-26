import type { Subject } from '@shared/constants';
import type {
  AiRequestListResponse,
  AiRequestListItem,
  AiRequestRecord,
  AppInfo,
  ApproveMinorResponse,
  AssetGcResult,
  AssetMeta,
  AssetUploadInput,
  BackupInfo,
  BackupListResponse,
  CreateAiRequestInput,
  CreateMinorResponse,
  KnowledgeTagListing,
  McpClientBundle,
  MergeMinorResponse,
  MdImportSkillResponse,
  PendingApprovalsResponse,
  PendingTagApproval,
  PurgeResult,
  QuestionDetail,
  QuestionFilters,
  QuestionSearchResult,
  QuestionUpdatePayload,
  QuestionWritePayload,
  RestoreBackupResponse,
  StatsResponse,
  SubmitReplyResult,
  VacuumResult,
} from './types';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: unknown;

  constructor(message: string, status: number, code = 'API_ERROR', details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

interface ApiErrorBody {
  error?: { code?: string; message?: string; details?: unknown };
}

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, init);
  } catch {
    throw new ApiError('无法连接 MistakeBook 服务，请确认后端正在运行', 0, 'NETWORK_ERROR');
  }

  let text = '';
  try {
    text = await response.text();
  } catch {
    text = '';
  }

  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }

  if (!response.ok) {
    const body = data as ApiErrorBody | null;
    const error = body?.error;
    throw new ApiError(
      error?.message ?? `请求失败（HTTP ${response.status}）`,
      response.status,
      error?.code ?? 'HTTP_ERROR',
      error?.details,
    );
  }

  return data as T;
}

function jsonRequest(method: string, body?: unknown): RequestInit {
  return {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  };
}

export function buildSearchParams(filters: QuestionFilters): URLSearchParams {
  const params = new URLSearchParams();
  const setText = (key: string, value: string | undefined): void => {
    if (value !== undefined && value !== '') params.set(key, value);
  };
  const setNumber = (key: string, value: number | undefined): void => {
    if (value !== undefined && Number.isFinite(value)) params.set(key, String(value));
  };
  const setBool = (key: string, value: boolean | undefined): void => {
    if (value !== undefined) params.set(key, value ? 'true' : 'false');
  };
  const setList = (key: string, values: number[] | undefined): void => {
    if (!values) return;
    for (const value of values) params.append(key, String(value));
  };

  setText('q', filters.q);
  setText('subject', filters.subject);
  setText('question_type', filters.question_type);
  setText('error_type', filters.error_type);
  setList('major_ids', filters.major_ids);
  setList('minor_ids', filters.minor_ids);
  setNumber('mastery_min', filters.mastery_min);
  setNumber('mastery_max', filters.mastery_max);
  setNumber('mastery_lt', filters.mastery_lt);
  setNumber('mastery_gt', filters.mastery_gt);
  setBool('has_image', filters.has_image);
  setBool('has_svg', filters.has_svg);
  setText('created_from', filters.created_from);
  setText('created_to', filters.created_to);
  setText('order_by', filters.order_by);
  setText('order', filters.order);
  setNumber('limit', filters.limit);
  setNumber('offset', filters.offset);
  setBool('deleted', filters.deleted);
  return params;
}

export function assetUrl(assetId: string): string {
  return `/api/assets/${encodeURIComponent(assetId)}`;
}

export function backupDownloadUrl(filename: string): string {
  return `/api/backups/${encodeURIComponent(filename)}/download`;
}

/** 读取 assets 表中的文本资源（应用场景：恢复练习会话保存的矢量批注 JSON） */
export async function getAssetText(assetId: string): Promise<string> {
  let response: Response;
  try {
    response = await fetch(assetUrl(assetId));
  } catch {
    throw new ApiError('无法连接 MistakeBook 服务', 0, 'NETWORK_ERROR');
  }
  if (!response.ok) {
    throw new ApiError(`读取资源失败（HTTP ${response.status}）`, response.status, 'ASSET_FETCH_FAILED');
  }
  return response.text();
}

export const api = {
  getInfo: (): Promise<AppInfo> => apiFetch<AppInfo>('/api/info'),
  getMcpClients: (): Promise<McpClientBundle> => apiFetch<McpClientBundle>('/api/mcp/clients'),
  getMdImportSkill: (): Promise<MdImportSkillResponse> =>
    apiFetch<MdImportSkillResponse>('/api/md-import/skill'),
  shutdown: (): Promise<{ ok: boolean; message?: string }> =>
    apiFetch<{ ok: boolean; message?: string }>('/api/shutdown', { method: 'POST' }),

  searchQuestions: (filters: QuestionFilters, init?: RequestInit): Promise<QuestionSearchResult> => {
    const query = buildSearchParams(filters).toString();
    return apiFetch<QuestionSearchResult>(`/api/questions${query ? `?${query}` : ''}`, init);
  },
  getQuestion: (id: string): Promise<QuestionDetail> =>
    apiFetch<QuestionDetail>(`/api/questions/${encodeURIComponent(id)}`),
  createQuestion: (payload: QuestionWritePayload): Promise<QuestionDetail> =>
    apiFetch<QuestionDetail>('/api/questions', jsonRequest('POST', payload)),
  updateQuestion: (id: string, patch: QuestionUpdatePayload): Promise<QuestionDetail> =>
    apiFetch<QuestionDetail>(`/api/questions/${encodeURIComponent(id)}`, jsonRequest('PATCH', patch)),
  softDeleteQuestion: (id: string): Promise<QuestionDetail> =>
    apiFetch<QuestionDetail>(`/api/questions/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  restoreQuestion: (id: string): Promise<QuestionDetail> =>
    apiFetch<QuestionDetail>(`/api/questions/${encodeURIComponent(id)}/restore`, { method: 'POST' }),
  purgeQuestion: (id: string): Promise<PurgeResult & { question_id: string }> =>
    apiFetch<PurgeResult & { question_id: string }>(`/api/questions/${encodeURIComponent(id)}/permanent`, {
      method: 'DELETE',
    }),
  emptyRecycleBin: (): Promise<PurgeResult> =>
    apiFetch<PurgeResult>('/api/recycle-bin/empty', { method: 'POST' }),

  getStats: (subject?: Subject): Promise<StatsResponse> => {
    const query = subject ? `?subject=${encodeURIComponent(subject)}` : '';
    return apiFetch<StatsResponse>(`/api/stats${query}`);
  },

  getKnowledgeTags: (subject?: Subject): Promise<KnowledgeTagListing> => {
    const query = subject ? `?subject=${encodeURIComponent(subject)}` : '';
    return apiFetch<KnowledgeTagListing>(`/api/knowledge-tags${query}`);
  },
  createMinorTag: (input: { major_id: number; name: string; approved_by_user: boolean }): Promise<CreateMinorResponse> =>
    apiFetch<CreateMinorResponse>('/api/knowledge-tags/minors', jsonRequest('POST', input)),
  renameMinorTag: (id: number, name: string): Promise<import('./types').MinorCategoryView> =>
    apiFetch<import('./types').MinorCategoryView>(
      `/api/knowledge-tags/minors/${encodeURIComponent(String(id))}`,
      jsonRequest('PATCH', { name }),
    ),
  mergeMinorTag: (sourceId: number, targetId: number): Promise<MergeMinorResponse> =>
    apiFetch<MergeMinorResponse>(
      `/api/knowledge-tags/minors/${encodeURIComponent(String(sourceId))}/merge`,
      jsonRequest('POST', { target_id: targetId }),
    ),
  deleteMinorTag: (id: number): Promise<{ deleted: boolean; minor_id: number }> =>
    apiFetch<{ deleted: boolean; minor_id: number }>(
      `/api/knowledge-tags/minors/${encodeURIComponent(String(id))}`,
      { method: 'DELETE' },
    ),

  listPendingApprovals: (status: 'pending' | 'approved' | 'rejected' | 'all' = 'pending'): Promise<PendingApprovalsResponse> =>
    apiFetch<PendingApprovalsResponse>(`/api/pending-tag-approvals?status=${encodeURIComponent(status)}`),
  approvePendingApproval: (id: string): Promise<ApproveMinorResponse> =>
    apiFetch<ApproveMinorResponse>(
      `/api/pending-tag-approvals/${encodeURIComponent(id)}/approve`,
      { method: 'POST' },
    ),
  rejectPendingApproval: (id: string): Promise<PendingTagApproval> =>
    apiFetch<PendingTagApproval>(
      `/api/pending-tag-approvals/${encodeURIComponent(id)}/reject`,
      { method: 'POST' },
    ),

  uploadAsset: (input: AssetUploadInput): Promise<AssetMeta> =>
    apiFetch<AssetMeta>('/api/assets', jsonRequest('POST', input)),
  collectOrphanAssets: (): Promise<AssetGcResult> =>
    apiFetch<AssetGcResult>('/api/maintenance/gc-assets', { method: 'POST' }),
  vacuum: (): Promise<VacuumResult> =>
    apiFetch<VacuumResult>('/api/maintenance/vacuum', { method: 'POST' }),

  createBackup: (): Promise<BackupInfo> => apiFetch<BackupInfo>('/api/backups', { method: 'POST' }),
  listBackups: (): Promise<BackupListResponse> => apiFetch<BackupListResponse>('/api/backups'),
  restoreBackup: (filename: string): Promise<RestoreBackupResponse> =>
    apiFetch<RestoreBackupResponse>(
      `/api/backups/${encodeURIComponent(filename)}/restore`,
      { method: 'POST' },
    ),

  listAiRequests: (filter?: {
    status?: string;
    question_id?: string;
    limit?: number;
  }): Promise<AiRequestListResponse> => {
    const params = new URLSearchParams();
    if (filter?.status) params.set('status', filter.status);
    if (filter?.question_id) params.set('question_id', filter.question_id);
    if (filter?.limit !== undefined) params.set('limit', String(filter.limit));
    const query = params.toString();
    return apiFetch<AiRequestListResponse>(`/api/ai-requests${query ? `?${query}` : ''}`);
  },
  createAiRequest: (payload: CreateAiRequestInput): Promise<AiRequestRecord> =>
    apiFetch<AiRequestRecord>('/api/ai-requests', jsonRequest('POST', payload)),
  appendAiRequestNote: (id: string, note: string): Promise<AiRequestRecord> =>
    apiFetch<AiRequestRecord>(`/api/ai-requests/${encodeURIComponent(id)}/note`, jsonRequest('POST', { note })),
  getAiRequest: (id: string): Promise<AiRequestListItem> =>
    apiFetch<AiRequestListItem>(`/api/ai-requests/${encodeURIComponent(id)}`),
  cancelAiRequest: (id: string): Promise<AiRequestListItem> =>
    apiFetch<AiRequestListItem>(`/api/ai-requests/${encodeURIComponent(id)}/cancel`, { method: 'POST' }),
  replyAiRequest: (
    id: string,
    payload: { reply_md: string; suggested_error_type?: string; suggested_score_delta?: number },
  ): Promise<SubmitReplyResult> =>
    apiFetch<SubmitReplyResult>(`/api/ai-requests/${encodeURIComponent(id)}/reply`, jsonRequest('POST', payload)),
};
