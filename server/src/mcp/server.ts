import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  MCP_LEGACY_VERSIONS,
  MCP_MODERN_VERSIONS,
  MCP_SUPPORTED_VERSIONS,
} from '../../../shared/version.ts';
import { AppError, describeError } from '../errors.ts';
import type { AppRuntime } from '../runtime.ts';
import { isRecord } from '../util/validate.ts';
import {
  MCP_SERVER_INSTRUCTIONS,
  MCP_TOOL_BY_NAME,
  SERVER_INFO,
  buildToolErrorResult,
  listToolDefinitions,
  type ToolResult,
} from './tools.ts';

const MAX_MCP_BODY_BYTES = 32 * 1024 * 1024;
const MODERN_LATEST = MCP_MODERN_VERSIONS[MCP_MODERN_VERSIONS.length - 1] ?? '2026-07-28';
const LEGACY_LATEST = MCP_LEGACY_VERSIONS[0] ?? '2025-11-25';
const SERVER_INFO_META = { 'io.modelcontextprotocol/serverInfo': SERVER_INFO } as const;
const TOOL_LIST_TTL_MS = 60_000;
const DISCOVER_TTL_MS = 3_600_000;

function writeJson(res: ServerResponse, status: number, payload: unknown, extraHeaders: Record<string, string> = {}): void {
  if (res.headersSent || res.writableEnded) return;
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(JSON.stringify(payload));
}

function rpcError(id: string | number | undefined, code: number, message: string, data?: unknown): Record<string, unknown> {
  const error: Record<string, unknown> = { code, message };
  if (data !== undefined) error.data = data;
  return {
    jsonrpc: '2.0',
    ...(id !== undefined ? { id } : {}),
    error,
  };
}

function sendRpcError(
  res: ServerResponse,
  status: number,
  id: string | number | undefined,
  code: number,
  message: string,
  data?: unknown,
): void {
  writeJson(res, status, rpcError(id, code, message, data));
}

function getHeader(req: IncomingMessage, name: string): string | undefined {
  const value = req.headers[name.toLowerCase()];
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.join(', ');
  return undefined;
}

function constantTimeEquals(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left, 'utf8');
  const rightBuffer = Buffer.from(right, 'utf8');
  if (leftBuffer.byteLength !== rightBuffer.byteLength) return false;
  return timingSafeEqual(leftBuffer, rightBuffer);
}

function decodeHeaderName(value: string): string {
  if (value.startsWith('=?base64?') && value.endsWith('?=')) {
    try {
      return Buffer.from(value.slice('=?base64?'.length, -2), 'base64').toString('utf8');
    } catch {
      return value;
    }
  }
  return value;
}

function isOriginAllowed(origin: string, runtime: AppRuntime): boolean {
  const port = runtime.listeningPort ?? runtime.config.port;
  const allowed = new Set([
    `http://127.0.0.1:${port}`,
    `http://localhost:${port}`,
    `http://[::1]:${port}`,
  ]);
  const host = runtime.config.host;
  if (host && host !== '0.0.0.0' && host !== '::' && host !== '127.0.0.1' && host !== 'localhost') {
    allowed.add(`http://${host}:${port}`);
  }
  return allowed.has(origin.trim().toLowerCase());
}

async function readMcpBody(req: IncomingMessage, limit: number): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buffer = typeof chunk === 'string' ? Buffer.from(chunk) : (chunk as Buffer);
    total += buffer.byteLength;
    if (total > limit) {
      throw new AppError(413, 'PAYLOAD_TOO_LARGE', `MCP 请求体超过上限 ${limit} 字节`);
    }
    chunks.push(buffer);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  if (text.trim() === '') throw new AppError(400, 'INVALID_JSON', '请求体为空');
  try {
    return JSON.parse(text);
  } catch {
    throw new AppError(400, 'INVALID_JSON', 'JSON 解析失败');
  }
}

type ToolCallOutcome =
  | { kind: 'ok'; toolResult: ToolResult }
  | { kind: 'protocolError'; message: string; code: number };

async function executeTool(
  runtime: AppRuntime,
  res: ServerResponse,
  params: Record<string, unknown>,
): Promise<ToolCallOutcome> {
  const name = params.name;
  if (typeof name !== 'string' || name.trim() === '') {
    return { kind: 'protocolError', message: 'tools/call 缺少 params.name', code: -32602 };
  }
  const tool = MCP_TOOL_BY_NAME.get(name);
  if (!tool) {
    return { kind: 'protocolError', message: `Unknown tool: ${name}`, code: -32602 };
  }
  const rawArguments = params.arguments;
  if (rawArguments !== undefined && !isRecord(rawArguments)) {
    return { kind: 'protocolError', message: 'tools/call 的 params.arguments 必须是对象', code: -32602 };
  }
  const args = (rawArguments as Record<string, unknown> | undefined) ?? {};

  const controller = new AbortController();
  const onClose = (): void => {
    if (!res.writableEnded) controller.abort();
  };
  res.on('close', onClose);
  try {
    const toolResult = await tool.handler({ runtime, signal: controller.signal }, args);
    return { kind: 'ok', toolResult };
  } catch (error) {
    return { kind: 'ok', toolResult: buildToolErrorResult(error) };
  } finally {
    res.off('close', onClose);
  }
}

function withServerMeta(result: ToolResult): Record<string, unknown> {
  return {
    resultType: 'complete',
    ...result,
    _meta: SERVER_INFO_META,
  };
}

async function handleMcpRequest(runtime: AppRuntime, req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== 'POST') {
    res.writeHead(405, {
      Allow: 'POST',
      'Content-Type': 'application/json; charset=utf-8',
    });
    res.end(
      JSON.stringify({
        error: 'method_not_allowed',
        message: 'MCP Streamable HTTP 端点仅接受 POST（无状态模式，不再提供 GET SSE / DELETE 会话）',
      }),
    );
    return;
  }

  // DNS rebinding 防护：浏览器携带 Origin 时只接受本机回环来源
  const origin = getHeader(req, 'origin');
  if (origin !== undefined && !isOriginAllowed(origin, runtime)) {
    sendRpcError(res, 403, undefined, -32600, 'Forbidden: invalid Origin');
    return;
  }

  // Bearer 鉴权（constant-time 比较）
  const authorization = getHeader(req, 'authorization') ?? '';
  const expectedAuthorization = `Bearer ${runtime.config.mcpToken}`;
  if (!constantTimeEquals(authorization, expectedAuthorization)) {
    res.writeHead(401, {
      'WWW-Authenticate': 'Bearer realm="MistakeBook"',
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end(
      JSON.stringify({
        error: 'invalid_token',
        error_description: '缺少或错误的 Authorization: Bearer <mcpToken>；令牌见 data/config.json',
      }),
    );
    return;
  }

  let parsed: unknown;
  try {
    parsed = await readMcpBody(req, MAX_MCP_BODY_BYTES);
  } catch (error) {
    if (error instanceof AppError && error.status === 413) {
      sendRpcError(res, 413, undefined, -32600, error.message);
    } else {
      sendRpcError(res, 400, undefined, -32700, 'Parse error');
    }
    return;
  }

  if (Array.isArray(parsed)) {
    sendRpcError(res, 400, undefined, -32600, 'Invalid Request: batch requests are not supported');
    return;
  }
  if (!isRecord(parsed) || parsed.jsonrpc !== '2.0' || typeof parsed.method !== 'string') {
    sendRpcError(res, 400, undefined, -32600, 'Invalid Request');
    return;
  }

  const method = parsed.method;
  const rawId = parsed.id;
  if (rawId === null) {
    sendRpcError(res, 400, undefined, -32600, 'Invalid Request: id must not be null');
    return;
  }
  if (rawId !== undefined && typeof rawId !== 'string' && typeof rawId !== 'number') {
    sendRpcError(res, 400, undefined, -32600, 'Invalid Request: id must be a string or number');
    return;
  }

  // JSON-RPC notification（无 id）：按 Streamable HTTP 规范返回 202 且无响应体
  if (rawId === undefined) {
    res.writeHead(202);
    res.end();
    return;
  }
  const id = rawId;

  const rawParams = parsed.params === undefined ? {} : parsed.params;
  if (!isRecord(rawParams)) {
    sendRpcError(res, 400, id, -32602, 'Invalid params: params must be an object');
    return;
  }
  const params = rawParams;
  const meta = isRecord(params._meta) ? params._meta : {};

  const headerVersion = getHeader(req, 'mcp-protocol-version');
  const bodyVersion =
    typeof meta['io.modelcontextprotocol/protocolVersion'] === 'string'
      ? meta['io.modelcontextprotocol/protocolVersion']
      : undefined;
  const isModern =
    method === 'server/discover' ||
    bodyVersion !== undefined ||
    (headerVersion !== undefined && (MCP_MODERN_VERSIONS as readonly string[]).includes(headerVersion));

  if (!isModern) {
    // ---------- Legacy 时代（2025-11-25 及更早，initialize 握手） ----------
    if (method === 'initialize') {
      const requested = typeof params.protocolVersion === 'string' ? params.protocolVersion : '';
      const negotiated = (MCP_LEGACY_VERSIONS as readonly string[]).includes(requested)
        ? requested
        : LEGACY_LATEST;
      writeJson(res, 200, {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: negotiated,
          capabilities: { tools: {} },
          serverInfo: SERVER_INFO,
          instructions: MCP_SERVER_INSTRUCTIONS,
        },
      });
      return;
    }
    if (method === 'ping') {
      writeJson(res, 200, { jsonrpc: '2.0', id, result: {} });
      return;
    }
    if (method === 'tools/list') {
      writeJson(res, 200, { jsonrpc: '2.0', id, result: { tools: listToolDefinitions() } });
      return;
    }
    if (method === 'tools/call') {
      const outcome = await executeTool(runtime, res, params);
      if (outcome.kind === 'protocolError') {
        sendRpcError(res, 200, id, outcome.code, outcome.message);
      } else {
        writeJson(res, 200, { jsonrpc: '2.0', id, result: outcome.toolResult });
      }
      return;
    }
    sendRpcError(res, 200, id, -32601, `Method not found: ${method}`);
    return;
  }

  // ---------- Modern 时代（2026-07-28，无状态每请求元数据） ----------
  if (bodyVersion === undefined) {
    sendRpcError(
      res,
      400,
      id,
      -32602,
      'Invalid params: _meta["io.modelcontextprotocol/protocolVersion"] is required',
    );
    return;
  }
  if (!isRecord(meta['io.modelcontextprotocol/clientCapabilities'])) {
    sendRpcError(
      res,
      400,
      id,
      -32602,
      'Invalid params: _meta["io.modelcontextprotocol/clientCapabilities"] is required',
    );
    return;
  }
  if (!(MCP_MODERN_VERSIONS as readonly string[]).includes(bodyVersion)) {
    sendRpcError(res, 400, id, -32022, 'Unsupported protocol version', {
      supported: [...MCP_SUPPORTED_VERSIONS],
      requested: bodyVersion,
    });
    return;
  }
  if (headerVersion === undefined || headerVersion !== bodyVersion) {
    sendRpcError(
      res,
      400,
      id,
      -32020,
      'Header mismatch: MCP-Protocol-Version header missing or does not match _meta protocolVersion',
    );
    return;
  }
  const mcpMethod = getHeader(req, 'mcp-method');
  if (mcpMethod === undefined || mcpMethod !== method) {
    sendRpcError(res, 400, id, -32020, 'Header mismatch: Mcp-Method header missing or does not match body method');
    return;
  }
  if (method === 'tools/call') {
    const toolName = params.name;
    if (typeof toolName !== 'string' || toolName.trim() === '') {
      sendRpcError(res, 400, id, -32602, 'Invalid params: tools/call requires params.name');
      return;
    }
    const mcpName = getHeader(req, 'mcp-name');
    if (mcpName === undefined || decodeHeaderName(mcpName) !== toolName) {
      sendRpcError(res, 400, id, -32020, 'Header mismatch: Mcp-Name header missing or does not match params.name');
      return;
    }
  }

  switch (method) {
    case 'server/discover': {
      writeJson(res, 200, {
        jsonrpc: '2.0',
        id,
        result: {
          resultType: 'complete',
          supportedVersions: [...MCP_SUPPORTED_VERSIONS],
          capabilities: { tools: {} },
          instructions: MCP_SERVER_INSTRUCTIONS,
          ttlMs: DISCOVER_TTL_MS,
          cacheScope: 'private',
          _meta: SERVER_INFO_META,
        },
      });
      return;
    }
    case 'ping': {
      writeJson(res, 200, {
        jsonrpc: '2.0',
        id,
        result: { resultType: 'complete', _meta: SERVER_INFO_META },
      });
      return;
    }
    case 'tools/list': {
      writeJson(res, 200, {
        jsonrpc: '2.0',
        id,
        result: {
          resultType: 'complete',
          tools: listToolDefinitions(),
          ttlMs: TOOL_LIST_TTL_MS,
          cacheScope: 'private',
          _meta: SERVER_INFO_META,
        },
      });
      return;
    }
    case 'tools/call': {
      const outcome = await executeTool(runtime, res, params);
      if (outcome.kind === 'protocolError') {
        sendRpcError(res, 200, id, outcome.code, outcome.message);
      } else {
        writeJson(res, 200, { jsonrpc: '2.0', id, result: withServerMeta(outcome.toolResult) });
      }
      return;
    }
    default: {
      // 2026-07-28: 未知 RPC 方法返回 HTTP 404 + JSON-RPC -32601
      sendRpcError(
        res,
        404,
        id,
        -32601,
        method === 'initialize'
          ? `Method not found: initialize 是 legacy 方法；本服务同时支持 2026-07-28（无状态 _meta）与 2025-11-25（initialize），请按对应版本发起`
          : `Method not found: ${method}`,
      );
      return;
    }
  }
}

export function createMcpHandler(runtime: AppRuntime): (req: IncomingMessage, res: ServerResponse) => void {
  return (req, res) => {
    void handleMcpRequest(runtime, req, res).catch((error) => {
      if (res.headersSent) {
        try {
          res.destroy();
        } catch {
          // 忽略
        }
        return;
      }
      sendRpcError(res, 500, undefined, -32603, `Internal server error: ${describeError(error)}`);
    });
  };
}

/** 供测试 / 文档使用的常量导出 */
export const MCP_PROTOCOL_INFO = {
  latestModernVersion: MODERN_LATEST,
  latestLegacyVersion: LEGACY_LATEST,
  supportedVersions: [...MCP_SUPPORTED_VERSIONS],
} as const;
