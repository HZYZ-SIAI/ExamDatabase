import { createReadStream, existsSync, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { APP_NAME, APP_VERSION, MCP_LEGACY_VERSIONS, MCP_MODERN_VERSIONS } from '../../../shared/version.ts';
import { AppError, badRequest, describeError, notFound, payloadTooLarge } from '../errors.ts';
import { buildMcpClientConfigs } from '../mcp/client-configs.ts';
import { buildMdImportSkill } from '../md-import-skill.ts';
import { resolveSkillFilePath } from '../paths.ts';
import type { AppRuntime } from '../runtime.ts';
import { MAX_ASSET_BASE64_CHARS, collectOrphanAssets, getAssetBlob, uploadAsset, vacuumDatabase } from '../services/assets.ts';
import { loadSkillContent } from '../skills.ts';
import {
  approvePendingTag,
  deleteMinorTag,
  listKnowledgeTags,
  listPendingTagApprovals,
  mergeMinorTags,
  rejectPendingTag,
  renameMinorTag,
  requestMinorTag,
} from '../services/knowledge-tags.ts';
import {
  createQuestion,
  emptyRecycleBin,
  getQuestion,
  purgeQuestion,
  restoreQuestion,
  searchQuestions,
  softDeleteQuestion,
  updateQuestion,
} from '../services/questions.ts';
import { getStats } from '../services/stats.ts';
import { backupFilePath, createBackup, listBackups, restoreBackup } from '../services/backups.ts';
import { ensureRecord, nowIso, readString } from '../util/validate.ts';

export interface ApiContext {
  runtime: AppRuntime;
  requestShutdown: () => void;
}

type RouteHandler = (
  ctx: ApiContext,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  params: string[],
) => Promise<void> | void;

interface RouteDefinition {
  method: string;
  pattern: RegExp;
  handler: RouteHandler;
}

const DEFAULT_BODY_LIMIT = 2 * 1024 * 1024;
const ASSET_BODY_LIMIT = MAX_ASSET_BASE64_CHARS + 2 * 1024 * 1024;

function sendJson(
  res: ServerResponse,
  status: number,
  payload: unknown,
  extraHeaders: Record<string, string> = {},
): void {
  if (res.headersSent || res.writableEnded) return;
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(JSON.stringify(payload));
}

async function readJsonBody(req: IncomingMessage, limit = DEFAULT_BODY_LIMIT): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buffer = typeof chunk === 'string' ? Buffer.from(chunk) : (chunk as Buffer);
    total += buffer.byteLength;
    if (total > limit) throw payloadTooLarge(`请求体超过上限 ${limit} 字节`);
    chunks.push(buffer);
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (text === '') return {};
  try {
    return JSON.parse(text);
  } catch {
    throw badRequest('请求体不是合法的 JSON', 'INVALID_JSON');
  }
}

function decodeParam(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    throw badRequest('URL 路径参数编码不合法');
  }
}

function searchParamsToObject(searchParams: URLSearchParams): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const key of new Set(searchParams.keys())) {
    const all = searchParams.getAll(key);
    result[key] = all.length > 1 ? all : all[0];
  }
  return result;
}

function clientFacingHost(host: string): string {
  return host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host;
}

function getRuntimePort(runtime: AppRuntime): number {
  return runtime.listeningPort ?? runtime.config.port;
}

function broadcastTagUpdated(ctx: ApiContext, payload: Record<string, unknown>): void {
  ctx.runtime.events.broadcast('tags:updated', payload);
}

const routes: RouteDefinition[] = [
  {
    method: 'GET',
    pattern: /^\/api\/health$/,
    handler: (_ctx, _req, res) => {
      sendJson(res, 200, { ok: true, name: APP_NAME, version: APP_VERSION, time: nowIso() });
    },
  },
  {
    method: 'GET',
    pattern: /^\/api\/info$/,
    handler: (ctx, _req, res) => {
      const { runtime } = ctx;
      const port = getRuntimePort(runtime);
      sendJson(res, 200, {
        name: APP_NAME,
        version: APP_VERSION,
        host: runtime.config.host,
        port,
        mcp_endpoint: `http://${clientFacingHost(runtime.config.host)}:${port}/mcp`,
        mcp_protocol_versions: {
          modern: [...MCP_MODERN_VERSIONS],
          legacy: [...MCP_LEGACY_VERSIONS],
        },
        data_dir: runtime.config.dataDir,
        db_path: runtime.config.dbPath,
        backups_dir: runtime.config.backupsDir,
        backup_retention: runtime.config.backupRetention,
        started_at: runtime.startedAt,
      });
    },
  },
  {
    method: 'GET',
    pattern: /^\/api\/mcp\/clients$/,
    handler: (ctx, _req, res) => {
      const { runtime } = ctx;
      const bundle = buildMcpClientConfigs({
        host: runtime.config.host,
        port: getRuntimePort(runtime),
        mcpToken: runtime.config.mcpToken,
        skillFilePath: resolveSkillFilePath(),
      });
      sendJson(res, 200, bundle);
    },
  },
  {
    method: 'GET',
    pattern: /^\/api\/skill$/,
    handler: (_ctx, _req, res) => {
      const content = loadSkillContent();
      if (content === null) throw notFound('未找到 SKILL.md 技能文件', 'SKILL_NOT_FOUND');
      const body = Buffer.from(content, 'utf8');
      res.writeHead(200, {
        'Content-Type': 'text/markdown; charset=utf-8',
        'Content-Length': String(body.byteLength),
        'Cache-Control': 'no-store',
      });
      res.end(body);
    },
  },
  {
    method: 'GET',
    pattern: /^\/api\/md-import\/skill$/,
    handler: (ctx, _req, res) => {
      sendJson(res, 200, buildMdImportSkill(ctx.runtime.dbHandle.get()));
    },
  },
  {
    method: 'POST',
    pattern: /^\/api\/shutdown$/,
    handler: (ctx, _req, res) => {
      sendJson(res, 200, { ok: true, message: 'MistakeBook 正在优雅退出，数据库连接将被安全关闭' });
      setImmediate(() => ctx.requestShutdown());
    },
  },
  {
    method: 'GET',
    pattern: /^\/api\/events$/,
    handler: (ctx, _req, res, url) => {
      const client = url.searchParams.get('client');
      ctx.runtime.events.addClient(res, client ? { client } : undefined);
    },
  },
  {
    method: 'GET',
    pattern: /^\/api\/questions$/,
    handler: (ctx, _req, res, url) => {
      const result = searchQuestions(ctx.runtime.dbHandle.get(), searchParamsToObject(url.searchParams));
      sendJson(res, 200, result);
    },
  },
  {
    method: 'POST',
    pattern: /^\/api\/questions$/,
    handler: async (ctx, req, res) => {
      const body = await readJsonBody(req);
      const question = createQuestion(ctx.runtime.dbHandle.get(), body);
      ctx.runtime.events.broadcast('data:changed', { entity: 'question', action: 'created', id: question.id });
      sendJson(res, 201, question);
    },
  },
  {
    method: 'GET',
    pattern: /^\/api\/questions\/([^/]+)$/,
    handler: (ctx, _req, res, _url, [id = '']) => {
      sendJson(res, 200, getQuestion(ctx.runtime.dbHandle.get(), id));
    },
  },
  {
    method: 'PATCH',
    pattern: /^\/api\/questions\/([^/]+)$/,
    handler: async (ctx, req, res, _url, [id = '']) => {
      const body = await readJsonBody(req);
      const question = updateQuestion(ctx.runtime.dbHandle.get(), id, body);
      ctx.runtime.events.broadcast('data:changed', { entity: 'question', action: 'updated', id: question.id });
      sendJson(res, 200, question);
    },
  },
  {
    method: 'DELETE',
    pattern: /^\/api\/questions\/([^/]+)$/,
    handler: (ctx, _req, res, _url, [id = '']) => {
      const question = softDeleteQuestion(ctx.runtime.dbHandle.get(), id);
      ctx.runtime.events.broadcast('data:changed', { entity: 'question', action: 'soft_deleted', id: question.id });
      sendJson(res, 200, question);
    },
  },
  {
    method: 'POST',
    pattern: /^\/api\/questions\/([^/]+)\/restore$/,
    handler: (ctx, _req, res, _url, [id = '']) => {
      const question = restoreQuestion(ctx.runtime.dbHandle.get(), id);
      ctx.runtime.events.broadcast('data:changed', { entity: 'question', action: 'restored', id: question.id });
      sendJson(res, 200, question);
    },
  },
  {
    method: 'DELETE',
    pattern: /^\/api\/questions\/([^/]+)\/permanent$/,
    handler: (ctx, _req, res, _url, [id = '']) => {
      const result = purgeQuestion(ctx.runtime.dbHandle.get(), id);
      ctx.runtime.events.broadcast('data:changed', { entity: 'question', action: 'purged', id });
      sendJson(res, 200, result);
    },
  },
  {
    method: 'POST',
    pattern: /^\/api\/recycle-bin\/empty$/,
    handler: (ctx, _req, res) => {
      const result = emptyRecycleBin(ctx.runtime.dbHandle.get());
      ctx.runtime.events.broadcast('data:changed', { entity: 'question', action: 'recycle_bin_emptied' });
      sendJson(res, 200, result);
    },
  },
  {
    method: 'GET',
    pattern: /^\/api\/stats$/,
    handler: (ctx, _req, res, url) => {
      const subject = url.searchParams.get('subject') ?? undefined;
      sendJson(res, 200, getStats(ctx.runtime.dbHandle.get(), { subject: subject ?? undefined }));
    },
  },
  {
    method: 'GET',
    pattern: /^\/api\/knowledge-tags$/,
    handler: (ctx, _req, res, url) => {
      const subject = url.searchParams.get('subject') ?? undefined;
      sendJson(res, 200, listKnowledgeTags(ctx.runtime.dbHandle.get(), subject ?? undefined));
    },
  },
  {
    method: 'POST',
    pattern: /^\/api\/knowledge-tags\/minors$/,
    handler: async (ctx, req, res) => {
      const body = await readJsonBody(req);
      const result = requestMinorTag(ctx.runtime.dbHandle.get(), body, { createdBy: 'user' });
      if (result.created) {
        broadcastTagUpdated(ctx, { action: 'created', minor: result.minor });
        if (result.approval) {
          ctx.runtime.events.broadcast('tags:pending', { action: 'approved', approval: result.approval });
        }
      } else if (!result.already_pending) {
        ctx.runtime.events.broadcast('tags:pending', { action: 'created', approval: result.approval });
      }
      sendJson(res, result.created ? 201 : 202, result);
    },
  },
  {
    method: 'PATCH',
    pattern: /^\/api\/knowledge-tags\/minors\/([^/]+)$/,
    handler: async (ctx, req, res, _url, [id = '']) => {
      const body = ensureRecord(await readJsonBody(req));
      const name = readString(body, 'name', {
        required: true,
        allowEmpty: false,
        maxLength: 80,
        trim: true,
      })!;
      const minor = renameMinorTag(ctx.runtime.dbHandle.get(), id, name);
      broadcastTagUpdated(ctx, { action: 'renamed', minor });
      sendJson(res, 200, minor);
    },
  },
  {
    method: 'POST',
    pattern: /^\/api\/knowledge-tags\/minors\/([^/]+)\/merge$/,
    handler: async (ctx, req, res, _url, [id = '']) => {
      const body = ensureRecord(await readJsonBody(req));
      const result = mergeMinorTags(ctx.runtime.dbHandle.get(), id, body.target_id);
      broadcastTagUpdated(ctx, { action: 'merged', ...result });
      sendJson(res, 200, result);
    },
  },
  {
    method: 'DELETE',
    pattern: /^\/api\/knowledge-tags\/minors\/([^/]+)$/,
    handler: (ctx, _req, res, _url, [id = '']) => {
      const result = deleteMinorTag(ctx.runtime.dbHandle.get(), id);
      broadcastTagUpdated(ctx, { action: 'deleted', minor_id: result.minor_id });
      sendJson(res, 200, result);
    },
  },
  {
    method: 'GET',
    pattern: /^\/api\/pending-tag-approvals$/,
    handler: (ctx, _req, res, url) => {
      const status = url.searchParams.get('status') ?? undefined;
      const items = listPendingTagApprovals(ctx.runtime.dbHandle.get(), status ?? undefined);
      sendJson(res, 200, { items, count: items.length });
    },
  },
  {
    method: 'POST',
    pattern: /^\/api\/pending-tag-approvals\/([^/]+)\/approve$/,
    handler: (ctx, _req, res, _url, [id = '']) => {
      const result = approvePendingTag(ctx.runtime.dbHandle.get(), id);
      if (result.created_minor) broadcastTagUpdated(ctx, { action: 'created', minor: result.minor });
      ctx.runtime.events.broadcast('tags:pending', { action: 'approved', approval: result.approval });
      sendJson(res, 200, result);
    },
  },
  {
    method: 'POST',
    pattern: /^\/api\/pending-tag-approvals\/([^/]+)\/reject$/,
    handler: (ctx, _req, res, _url, [id = '']) => {
      const approval = rejectPendingTag(ctx.runtime.dbHandle.get(), id);
      ctx.runtime.events.broadcast('tags:pending', { action: 'rejected', approval });
      sendJson(res, 200, approval);
    },
  },
  {
    method: 'POST',
    pattern: /^\/api\/assets$/,
    handler: async (ctx, req, res) => {
      const body = await readJsonBody(req, ASSET_BODY_LIMIT);
      const result = uploadAsset(ctx.runtime.dbHandle.get(), body);
      sendJson(res, result.deduplicated ? 200 : 201, result);
    },
  },
  {
    method: 'GET',
    pattern: /^\/api\/assets\/([^/]+)$/,
    handler: (ctx, req, res, _url, [id = '']) => {
      const blob = getAssetBlob(ctx.runtime.dbHandle.get(), id);
      if (!blob) throw notFound(`资源不存在：${id}`, 'ASSET_NOT_FOUND');
      const etag = `"${blob.sha256}"`;
      const cacheHeaders = {
        ETag: etag,
        'Cache-Control': 'public, max-age=31536000, immutable',
      };
      const ifNoneMatch = req.headers['if-none-match'];
      const matched =
        typeof ifNoneMatch === 'string' &&
        (ifNoneMatch.trim() === '*' ||
          ifNoneMatch
            .split(',')
            .map((value) => value.trim())
            .includes(etag));
      if (matched) {
        res.writeHead(304, cacheHeaders);
        res.end();
        return;
      }
      const data = Buffer.from(blob.data);
      res.writeHead(200, {
        'Content-Type': blob.mime_type,
        'Content-Length': String(data.byteLength),
        ...cacheHeaders,
      });
      res.end(data);
    },
  },
  {
    method: 'POST',
    pattern: /^\/api\/maintenance\/gc-assets$/,
    handler: (ctx, _req, res) => {
      sendJson(res, 200, collectOrphanAssets(ctx.runtime.dbHandle.get()));
    },
  },
  {
    method: 'POST',
    pattern: /^\/api\/maintenance\/vacuum$/,
    handler: (ctx, _req, res) => {
      const result = vacuumDatabase(ctx.runtime.dbHandle.get(), ctx.runtime.dbHandle.dbPath);
      sendJson(res, 200, result);
    },
  },
  {
    method: 'POST',
    pattern: /^\/api\/backups$/,
    handler: (ctx, _req, res) => {
      const { config } = ctx.runtime;
      const backup = createBackup(ctx.runtime.dbHandle.get(), config.backupsDir, config.backupRetention);
      sendJson(res, 201, backup);
    },
  },
  {
    method: 'GET',
    pattern: /^\/api\/backups$/,
    handler: (ctx, _req, res) => {
      const { config } = ctx.runtime;
      sendJson(res, 200, {
        backups: listBackups(config.backupsDir),
        retention: config.backupRetention,
      });
    },
  },
  {
    method: 'GET',
    pattern: /^\/api\/backups\/([^/]+)\/download$/,
    handler: (ctx, _req, res, _url, [filenameRaw = '']) => {
      const filePath = backupFilePath(ctx.runtime.config.backupsDir, filenameRaw);
      if (!existsSync(filePath)) throw notFound(`备份快照不存在：${filenameRaw}`, 'BACKUP_NOT_FOUND');
      const stat = statSync(filePath);
      if (!stat.isFile()) throw notFound(`备份快照不存在：${filenameRaw}`, 'BACKUP_NOT_FOUND');
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(stat.size),
        'Content-Disposition': `attachment; filename="${filenameRaw}"`,
        'Cache-Control': 'no-store',
      });
      const stream = createReadStream(filePath);
      stream.on('error', () => {
        try {
          res.destroy();
        } catch {
          // 忽略
        }
      });
      stream.pipe(res);
    },
  },
  {
    method: 'POST',
    pattern: /^\/api\/backups\/([^/]+)\/restore$/,
    handler: (ctx, _req, res, _url, [filename = '']) => {
      const result = restoreBackup(ctx.runtime, filename);
      sendJson(res, 200, result);
    },
  },
  {
    method: 'POST',
    pattern: /^\/api\/ai-requests$/,
    handler: async (ctx, req, res) => {
      const body = await readJsonBody(req);
      const record = ctx.runtime.aiRequests.create(body);
      sendJson(res, 201, record);
    },
  },
  {
    method: 'GET',
    pattern: /^\/api\/ai-requests$/,
    handler: (ctx, _req, res, url) => {
      const filter: Record<string, unknown> = {};
      const status = url.searchParams.get('status');
      if (status !== null && status !== '') filter.status = status;
      const questionId = url.searchParams.get('question_id');
      if (questionId !== null && questionId !== '') filter.question_id = questionId;
      const limit = url.searchParams.get('limit');
      if (limit !== null && limit !== '') filter.limit = limit;
      const items = ctx.runtime.aiRequests.list(filter);
      sendJson(res, 200, { items, count: items.length });
    },
  },
  {
    method: 'GET',
    pattern: /^\/api\/ai-requests\/([^/]+)$/,
    handler: (ctx, _req, res, _url, [id = '']) => {
      sendJson(res, 200, ctx.runtime.aiRequests.get(id));
    },
  },
  {
    method: 'POST',
    pattern: /^\/api\/ai-requests\/([^/]+)\/cancel$/,
    handler: (ctx, _req, res, _url, [id = '']) => {
      sendJson(res, 200, ctx.runtime.aiRequests.cancel(id));
    },
  },
  {
    method: 'POST',
    pattern: /^\/api\/ai-requests\/([^/]+)\/reply$/,
    handler: async (ctx, req, res, _url, [id = '']) => {
      const body = ensureRecord(await readJsonBody(req));
      const result = ctx.runtime.aiRequests.submitReply({ ...body, request_id: id });
      sendJson(res, 200, result);
    },
  },
  {
    method: 'POST',
    pattern: /^\/api\/ai-requests\/([^/]+)\/note$/,
    handler: async (ctx, req, res, _url, [id = '']) => {
      const body = ensureRecord(await readJsonBody(req));
      sendJson(res, 200, ctx.runtime.aiRequests.appendNote({ ...body, request_id: id }));
    },
  },
];

function findRoute(method: string, pathname: string): { route: RouteDefinition; match: RegExpMatchArray } | null {
  for (const route of routes) {
    if (route.method !== method) continue;
    const match = pathname.match(route.pattern);
    if (match) return { route, match };
  }
  return null;
}

export async function handleApiRequest(
  ctx: ApiContext,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
): Promise<void> {
  try {
    if (url.pathname === '/api/major-categories' || url.pathname.startsWith('/api/major-categories/')) {
      throw new AppError(
        403,
        'MAJOR_CATEGORY_LOCKED',
        '知识点大类由数据库触发器锁定，禁止通过 API 新增、修改或删除；请使用 GET /api/knowledge-tags 读取',
      );
    }

    const method = (req.method ?? 'GET').toUpperCase();
    const found = findRoute(method, url.pathname);
    if (!found) {
      sendJson(res, 404, {
        error: { code: 'NOT_FOUND', message: `接口不存在：${method} ${url.pathname}` },
      });
      return;
    }

    const params = found.match.slice(1).map((value) => decodeParam(value));
    await found.route.handler(ctx, req, res, url, params);
  } catch (error) {
    if (res.headersSent) {
      try {
        res.end();
      } catch {
        // 忽略
      }
      return;
    }
    if (error instanceof AppError) {
      sendJson(res, error.status, {
        error: {
          code: error.code,
          message: error.message,
          ...(error.details !== undefined ? { details: error.details } : {}),
        },
      });
      return;
    }
    sendJson(res, 500, {
      error: { code: 'INTERNAL_ERROR', message: describeError(error) },
    });
  }
}
