import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { APP_NAME, APP_VERSION } from '../../shared/version.ts';
import { createApp, type MistakeBookApp } from './app.ts';
import { describeError } from './errors.ts';
import { isPackagedSea, resolveAppRoot } from './paths.ts';
import { ensureSkillFile } from './skills.ts';

function loadDevEnvFile(): void {
  if (isPackagedSea()) return;
  const envPath = path.join(resolveAppRoot(), '.env');
  if (!existsSync(envPath)) return;
  try {
    const loader = (process as unknown as { loadEnvFile?: (filePath: string) => void }).loadEnvFile;
    if (typeof loader === 'function') loader.call(process, envPath);
  } catch (error) {
    console.warn(`[${APP_NAME}] 忽略 .env 载入失败：${describeError(error)}`);
  }
}

function clientFacingHost(host: string): string {
  return host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host;
}

function openBrowser(url: string): void {
  try {
    const platform = process.platform;
    const child =
      platform === 'win32'
        ? spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true })
        : platform === 'darwin'
          ? spawn('open', [url], { detached: true, stdio: 'ignore' })
          : spawn('xdg-open', [url], { detached: true, stdio: 'ignore' });
    child.on('error', () => {
      // 打不开浏览器不阻塞服务
    });
    child.unref();
  } catch {
    // 忽略
  }
}

async function main(): Promise<void> {
  loadDevEnvFile();

  const skillRelease = ensureSkillFile();
  if (skillRelease.released) {
    console.log(`[${APP_NAME}] 已释放技能文件：${skillRelease.path}`);
  } else if (skillRelease.note) {
    console.warn(`[${APP_NAME}] ${skillRelease.note}`);
  }

  let app: MistakeBookApp | null = null;
  let shuttingDown = false;

  const shutdown = async (exitCode: number): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    try {
      if (app) await app.close();
    } catch (error) {
      console.error(`[${APP_NAME}] 关闭服务时出错：${describeError(error)}`);
    } finally {
      process.exit(exitCode);
    }
  };

  try {
    app = createApp({
      onShutdownRequested: () => {
        void shutdown(0);
      },
    });
  } catch (error) {
    console.error(`[${APP_NAME}] 启动失败：${describeError(error)}`);
    process.exitCode = 1;
    return;
  }

  try {
    await app.listen();
  } catch (error) {
    const errno = error as NodeJS.ErrnoException;
    const port = app.runtime.config.port;
    if (errno.code === 'EADDRINUSE') {
      console.error(`[${APP_NAME}] 端口 ${port} 已被占用，无法启动。`);
      console.error('  处理方式：');
      console.error(`    1. 修改 ${app.runtime.config.configPath} 中的 "port" 字段，或设置环境变量 MISTAKEBOOK_PORT；`);
      console.error('    2. 或关闭占用该端口的其它程序（例如另一个已启动的 MistakeBook）后重试。');
    } else if (errno.code === 'EACCES') {
      console.error(`[${APP_NAME}] 没有权限监听 ${app.runtime.config.host}:${port}（EACCES）。请更换端口或检查权限。`);
    } else {
      console.error(`[${APP_NAME}] 监听失败：${describeError(error)}`);
    }
    await app.close();
    process.exitCode = 1;
    return;
  }

  const port = app.runtime.listeningPort ?? app.runtime.config.port;
  const displayHost = clientFacingHost(app.runtime.config.host);
  const baseUrl = `http://${displayHost}:${port}`;

  console.log(`[${APP_NAME}] v${APP_VERSION} 已启动`);
  console.log(`  网页端：  ${baseUrl}`);
  console.log(`  MCP：     ${baseUrl}/mcp  （Authorization: Bearer 令牌见 ${app.runtime.config.configPath}）`);
  console.log(`  数据目录：${app.runtime.config.dataDir}`);
  console.log(`  技能文件：${skillRelease.path}`);

  if (app.runtime.config.autoOpenBrowser) {
    openBrowser(baseUrl);
  }

  process.on('SIGINT', () => {
    console.log(`\n[${APP_NAME}] 收到退出信号，正在安全关闭数据库连接…`);
    void shutdown(0);
  });
  process.on('SIGTERM', () => {
    void shutdown(0);
  });
  process.on('uncaughtException', (error) => {
    console.error(`[${APP_NAME}] 未捕获异常：${describeError(error)}`);
    void shutdown(1);
  });
  process.on('unhandledRejection', (reason) => {
    console.error(`[${APP_NAME}] 未处理的 Promise 拒绝：${describeError(reason)}`);
  });
}

main().catch((error) => {
  console.error(`[${APP_NAME}] 启动失败：${describeError(error)}`);
  process.exitCode = 1;
});
