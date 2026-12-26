import { existsSync, readFileSync, statSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { getAsset } from 'node:sea';
import { APP_NAME, APP_VERSION } from '../../shared/version.ts';
import { loadRuntimeConfig, type LoadConfigOptions } from './config.ts';
import { initializeDatabase } from './db/migrate.ts';
import { DbHandle, openMistakeDatabase } from './db/sqlite.ts';
import { createMcpHandler } from './mcp/server.ts';
import { isPackagedSea, resolveAppRoot } from './paths.ts';
import { EventBus } from './realtime/event-bus.ts';
import { handleApiRequest, type ApiContext } from './routes/api.ts';
import type { AppRuntime } from './runtime.ts';
import { AiRequestCenter } from './services/ai-requests.ts';
import { nowIso } from './util/validate.ts';

export interface CreateAppOptions extends LoadConfigOptions {
  /** 仅测试 / 特殊场景：覆盖监听端口（0 表示系统分配临时端口） */
  listenPort?: number;
  hostOverride?: string;
  /** 收到 POST /api/shutdown 时触发的回调（由入口负责优雅退出） */
  onShutdownRequested?: () => void;
}

export interface MistakeBookApp {
  runtime: AppRuntime;
  server: http.Server;
  listen(): Promise<{ host: string; port: number }>;
  close(): Promise<void>;
}

const WEB_MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.wasm': 'application/wasm',
  '.map': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
};

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);

function normalizeHostname(hostname: string): string {
  return hostname.replace(/^\[/, '').replace(/\]$/, '').toLowerCase();
}

function isLoopbackHostname(hostname: string): boolean {
  return LOOPBACK_HOSTS.has(normalizeHostname(hostname));
}

function isHostHeaderAllowed(hostHeader: string | undefined, boundHost: string): boolean {
  if (!isLoopbackHostname(boundHost)) return true;
  if (typeof hostHeader !== 'string' || hostHeader.trim() === '') return false;
  try {
    const parsed = new URL(`http://${hostHeader}`);
    return isLoopbackHostname(parsed.hostname);
  } catch {
    return false;
  }
}

function mimeTypeFor(filePath: string): string {
  return WEB_MIME_TYPES[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream';
}

function loadSeaWebAsset(key: string): Buffer | null {
  try {
    const asset = getAsset(key);
    if (typeof asset === 'string') return Buffer.from(asset, 'utf8');
    return Buffer.from(asset as ArrayBuffer);
  } catch {
    return null;
  }
}

interface ResolvedWebAsset {
  buffer: Buffer;
  contentType: string;
  immutable: boolean;
}

function resolveWebAsset(pathname: string, webDistDir: string, hasDiskDist: boolean): ResolvedWebAsset | null {
  let relative: string;
  try {
    relative = decodeURIComponent(pathname).replace(/\\/g, '/');
  } catch {
    return null;
  }
  relative = relative.replace(/^\/+/, '');
  if (relative === '') relative = 'index.html';
  if (relative.split('/').some((segment) => segment === '..')) return null;

  if (isPackagedSea()) {
    let key = `web/${relative}`;
    let buffer = loadSeaWebAsset(key);
    if (!buffer && path.extname(relative) === '') {
      key = 'web/index.html';
      buffer = loadSeaWebAsset(key);
    }
    if (!buffer) return null;
    return {
      buffer,
      contentType: mimeTypeFor(key),
      immutable: key.startsWith('web/assets/'),
    };
  }

  if (!hasDiskDist) return null;
  const root = path.resolve(webDistDir);
  let candidate = path.resolve(root, relative);
  if (candidate !== root && !candidate.startsWith(`${root}${path.sep}`)) return null;

  if (!existsSync(candidate) || !statSync(candidate).isFile()) {
    if (path.extname(relative) !== '') return null;
    candidate = path.join(root, 'index.html');
    if (!existsSync(candidate)) return null;
  }
  try {
    const relFromRoot = path.relative(root, candidate).replace(/\\/g, '/');
    return {
      buffer: readFileSync(candidate),
      contentType: mimeTypeFor(candidate),
      immutable: relFromRoot.startsWith('assets/'),
    };
  } catch {
    return null;
  }
}

export function createApp(options: CreateAppOptions = {}): MistakeBookApp {
  const config = loadRuntimeConfig({ dataDir: options.dataDir, env: options.env });
  const db = openMistakeDatabase(config.dbPath);
  try {
    initializeDatabase(db);
  } catch (error) {
    try {
      db.close();
    } catch {
      // 忽略
    }
    throw error;
  }

  const dbHandle = new DbHandle(config.dbPath, db);
  const events = new EventBus();
  const aiRequests = new AiRequestCenter(dbHandle, events);
  const runtime: AppRuntime = {
    config,
    dbHandle,
    events,
    aiRequests,
    startedAt: nowIso(),
    listeningPort: null,
  };

  const mcpHandler = createMcpHandler(runtime);
  const apiContext: ApiContext = {
    runtime,
    requestShutdown: () => {
      options.onShutdownRequested?.();
    },
  };

  const appRoot = resolveAppRoot();
  const webDistDir = path.join(appRoot, 'web', 'dist');
  const hasDiskDist = !isPackagedSea() && existsSync(path.join(webDistDir, 'index.html'));

  let closed = false;

  const server = http.createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://localhost');

      if (!isHostHeaderAllowed(req.headers.host, config.host)) {
        res.writeHead(403, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.end(
          JSON.stringify({
            error: {
              code: 'FORBIDDEN_HOST',
              message: 'Host 头不是本机回环地址；已拒绝请求以防 DNS rebinding',
            },
          }),
        );
        return;
      }

      if (url.pathname === '/mcp') {
        mcpHandler(req, res);
        return;
      }

      if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
        await handleApiRequest(apiContext, req, res, url);
        return;
      }

      // 静态前端（Vue 构建产物 web/dist；SEA 模式从 assets `web/*` 读取）
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, {
          Allow: 'GET, HEAD',
          'Content-Type': 'application/json; charset=utf-8',
        });
        res.end(
          JSON.stringify({
            error: { code: 'METHOD_NOT_ALLOWED', message: '静态资源仅支持 GET / HEAD' },
          }),
        );
        return;
      }

      const asset = resolveWebAsset(url.pathname, webDistDir, hasDiskDist);
      if (asset) {
        res.writeHead(200, {
          'Content-Type': asset.contentType,
          'Content-Length': String(asset.buffer.byteLength),
          'Cache-Control': asset.immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
        });
        if (req.method === 'HEAD') res.end();
        else res.end(asset.buffer);
        return;
      }

      if (path.extname(url.pathname) === '') {
        const placeholder = `<!doctype html>
<html lang="zh-CN">
  <head><meta charset="utf-8" /><title>${APP_NAME}</title></head>
  <body style="font-family: system-ui, sans-serif; padding: 32px; line-height: 1.6">
    <h1>${APP_NAME} v${APP_VERSION} 后端服务已启动</h1>
    <p>前端静态资源未找到：请确认单文件版已内嵌 web/* 资源，或在开发模式下先执行 npm run build:web。当前可用：</p>
    <ul>
      <li><code>GET /api/health</code> — 健康检查</li>
      <li><code>GET /api/info</code> — 服务信息</li>
      <li><code>POST /mcp</code> — MCP Streamable HTTP 端点（需 Bearer Token）</li>
    </ul>
  </body>
</html>`;
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        if (req.method === 'HEAD') res.end();
        else res.end(placeholder);
        return;
      }

      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
    })().catch((error) => {
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(
          JSON.stringify({
            error: {
              code: 'INTERNAL_ERROR',
              message: error instanceof Error ? error.message : String(error),
            },
          }),
        );
      } else {
        try {
          res.destroy();
        } catch {
          // 忽略
        }
      }
    });
  });

  const listenPort = options.listenPort ?? config.port;
  const listenHost = options.hostOverride ?? config.host;

  return {
    runtime,
    server,
    listen() {
      return new Promise((resolve, reject) => {
        const onError = (error: NodeJS.ErrnoException): void => {
          server.off('listening', onListening);
          reject(error);
        };
        const onListening = (): void => {
          server.off('error', onError);
          const address = server.address();
          const actualPort =
            address !== null && typeof address === 'object' ? address.port : listenPort;
          runtime.listeningPort = actualPort;
          resolve({ host: listenHost, port: actualPort });
        };
        server.once('error', onError);
        server.once('listening', onListening);
        server.listen(listenPort, listenHost);
      });
    },
    async close() {
      if (closed) return;
      closed = true;
      try {
        aiRequests.close();
      } catch {
        // 忽略
      }
      try {
        events.closeAll();
      } catch {
        // 忽略
      }
      await new Promise<void>((resolve) => {
        let settled = false;
        const finish = (): void => {
          if (settled) return;
          settled = true;
          clearTimeout(forceTimer);
          resolve();
        };
        server.close(() => finish());
        server.closeIdleConnections?.();
        const forceTimer = setTimeout(() => {
          server.closeAllConnections?.();
          finish();
        }, 800);
        forceTimer.unref?.();
      });
      dbHandle.close();
    },
  };
}
