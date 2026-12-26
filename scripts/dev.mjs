import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const children = [];
let stopping = false;

function run(label, args, envOverrides = {}) {
  const child = spawn(process.execPath, args, {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, ...envOverrides },
  });
  children.push(child);
  child.on('exit', (code) => {
    if (stopping) return;
    console.error(`[dev] ${label} 退出（code=${code ?? 'null'}），正在停止其它子进程…`);
    shutdown(code ?? 1);
  });
  return child;
}

function shutdown(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    try {
      child.kill();
    } catch {
      // 忽略
    }
  }
  process.exit(code);
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

// 并行 dev 模式下 Vite 也会向同一终端输出日志，默认关闭后端 TUI（设置 MISTAKEBOOK_TUI=1 可强制启用）
run('server', ['--watch', path.join(root, 'server', 'src', 'index.ts')], {
  MISTAKEBOOK_TUI: process.env.MISTAKEBOOK_TUI ?? '0',
});

const viteConfig = path.join(root, 'web', 'vite.config.ts');
const viteBin = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js');
if (existsSync(viteConfig) && existsSync(viteBin)) {
  run('web', [viteBin, '--config', 'web/vite.config.ts']);
} else {
  console.log('[dev] 未找到 web/vite.config.ts（阶段 3 交付后可用），当前仅启动后端 + SSE + MCP。');
}
