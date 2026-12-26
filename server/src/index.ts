import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { APP_NAME, APP_VERSION } from '../../shared/version.ts';
import { createApp, type MistakeBookApp } from './app.ts';
import { describeError } from './errors.ts';
import { isPackagedSea, resolveAppRoot } from './paths.ts';
import { ensureSkillFile, type SkillReleaseResult } from './skills.ts';
import { shouldUseTui, startTui, type TuiController } from './tui.ts';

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

function printPlainBanner(options: {
  baseUrl: string;
  configPath: string;
  dataDir: string;
  skillPath: string;
  skillRelease: SkillReleaseResult;
}): void {
  if (options.skillRelease.released) {
    console.log(`[${APP_NAME}] 已释放技能文件：${options.skillRelease.path}`);
  } else if (options.skillRelease.note) {
    console.warn(`[${APP_NAME}] ${options.skillRelease.note}`);
  }
  console.log(`[${APP_NAME}] v${APP_VERSION} 已启动`);
  console.log(`  网页端：  ${options.baseUrl}`);
  console.log(
    `  MCP：     ${options.baseUrl}/mcp  （Authorization: Bearer 令牌见 ${options.configPath}）`,
  );
  console.log(`  MCP 管理：${options.baseUrl}/mcp-manage（Setup Prompt / 三端配置 / SKILL.md）`);
  console.log(`  数据目录：${options.dataDir}`);
  console.log(`  技能文件：${options.skillPath}`);
  console.log('  提示：TTY 终端下默认启用现代 TUI 控制台（MISTAKEBOOK_TUI=0 可回退纯日志）');
}

async function main(): Promise<void> {
  loadDevEnvFile();

  const skillRelease = ensureSkillFile();

  let app: MistakeBookApp | null = null;
  let tui: TuiController | null = null;
  let shuttingDown = false;

  const shutdown = async (exitCode: number): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    let closeError: unknown = null;
    try {
      if (app) await app.close();
    } catch (error) {
      closeError = error;
    }
    const hadTui = tui !== null;
    try {
      tui?.stop();
    } catch {
      // 忽略终端恢复异常，确保仍可退出
    }
    tui = null;
    if (closeError) {
      console.error(`[${APP_NAME}] 关闭服务时出错：${describeError(closeError)}`);
    }
    if (hadTui) {
      console.log(`[${APP_NAME}] 已安全退出（数据库连接已安全关闭）`);
    }
    process.exit(exitCode);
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
  const useTui = shouldUseTui();

  if (useTui) {
    const runtime = app.runtime;
    tui = startTui({
      runtime,
      skillPath: skillRelease.path,
      baseUrl,
      onOpenBrowser: (url) => openBrowser(url),
      onShutdown: () => {
        void shutdown(0);
      },
    });
    if (skillRelease.released) {
      tui.addActivity(`已释放技能文件：${skillRelease.path}`, 'ok');
    } else if (skillRelease.note) {
      tui.addActivity(skillRelease.note, 'warn');
    }
    tui.addActivity(
      `服务已启动 · ${isPackagedSea() ? 'SEA 单文件' : '开发模式'} · 监听 ${baseUrl}`,
      'ok',
    );
  } else {
    printPlainBanner({
      baseUrl,
      configPath: app.runtime.config.configPath,
      dataDir: app.runtime.config.dataDir,
      skillPath: skillRelease.path,
      skillRelease,
    });
  }

  if (app.runtime.config.autoOpenBrowser) {
    if (tui) {
      tui.addActivity(`已自动打开默认浏览器：${baseUrl}（按 O 可再次打开）`, 'ok');
    }
    openBrowser(baseUrl);
  }

  process.on('SIGINT', () => {
    if (!tui) console.log(`\n[${APP_NAME}] 收到退出信号，正在安全关闭数据库连接…`);
    void shutdown(0);
  });
  process.on('SIGTERM', () => {
    void shutdown(0);
  });
  process.on('uncaughtException', (error) => {
    try {
      tui?.stop();
    } catch {
      // 忽略
    }
    tui = null;
    console.error(`[${APP_NAME}] 未捕获异常：${describeError(error)}`);
    void shutdown(1);
  });
  process.on('unhandledRejection', (reason) => {
    if (tui) {
      tui.addActivity(`未处理的 Promise 拒绝：${describeError(reason)}`, 'error');
    } else {
      console.error(`[${APP_NAME}] 未处理的 Promise 拒绝：${describeError(reason)}`);
    }
  });
}

main().catch((error) => {
  console.error(`[${APP_NAME}] 启动失败：${describeError(error)}`);
  process.exitCode = 1;
});
