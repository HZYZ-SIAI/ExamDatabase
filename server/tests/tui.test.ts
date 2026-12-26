import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { EventBus } from '../src/realtime/event-bus.ts';
import type { AppRuntime } from '../src/runtime.ts';
import {
  buildTuiFrame,
  displayWidth,
  shouldUseTui,
  startTui,
  stripAnsi,
  type TuiSnapshot,
} from '../src/tui.ts';

function makeSnapshot(overrides: Partial<TuiSnapshot> = {}): TuiSnapshot {
  return {
    appName: 'MistakeBook',
    version: '0.1.0',
    runtimeMode: 'SEA 单文件',
    webUrl: 'http://127.0.0.1:3210',
    mcpUrl: 'http://127.0.0.1:3210/mcp',
    mcpManageUrl: 'http://127.0.0.1:3210/mcp-manage',
    dataDir: 'C:\\MistakeBook\\data',
    skillPath: 'C:\\MistakeBook\\skills\\mistake-book\\SKILL.md',
    configPath: 'C:\\MistakeBook\\data\\config.json',
    protocolText: '现代 2026-07-28 · legacy 2025-11-25 / 2025-06-18 / 2025-03-26',
    tokenHint: '已隐藏 · 在「MCP 管理」页复制 Setup Prompt / 配置',
    uptimeSec: 83,
    stats: {
      activeQuestions: 12,
      deletedQuestions: 2,
      pendingAi: 1,
      sseClients: 1,
      assetCount: 5,
      assetBytes: 2048,
      dbBytes: 65536,
      backupCount: 3,
    },
    events: [
      { time: '10:00:01', text: '服务已启动 · SEA 单文件', level: 'ok' },
      {
        time: '10:00:02',
        text: '新 AI 求助：卡住了 · 题目 12345678…（含中文长文本事件用于测试自动换行是否会破坏框线与对齐）',
        level: 'info',
      },
      { time: '10:00:03', text: 'AI 求助：AI 已回复', level: 'ok' },
    ],
    columns: 110,
    rows: 30,
    color: true,
    ...overrides,
  };
}

test('TUI 宽度工具：中文全角按 2 列、忽略 ANSI 序列', () => {
  assert.equal(displayWidth('中文abc'), 7);
  assert.equal(displayWidth('\x1b[1;38;5;117mMistakeBook\x1b[0m'), 11);
  assert.equal(stripAnsi('\x1b[1;38;5;117mMistakeBook\x1b[0m'), 'MistakeBook');
  assert.equal(displayWidth('现代 2026-07-28'), 15);
});

test('TUI 帧：宽屏 / 窄屏每行可见宽度严格一致且信息完整', () => {
  const wide = makeSnapshot({ columns: 110, rows: 30, color: true });
  const wideLines = buildTuiFrame(wide);
  assert.ok(wideLines.length <= wide.rows, `宽屏帧行数 ${wideLines.length} 超过终端高度 ${wide.rows}`);
  for (const line of wideLines) {
    assert.equal(displayWidth(line), 110, `宽屏行宽不一致：${stripAnsi(line)}`);
  }
  const wideText = stripAnsi(wideLines.join('\n'));
  assert.match(wideText, /MistakeBook v0\.1\.0/);
  assert.match(wideText, /http:\/\/127\.0\.0\.1:3210\/mcp-manage/);
  assert.match(wideText, /连接信息/);
  assert.match(wideText, /实时指标/);
  assert.match(wideText, /错题 \/ 回收站/);
  assert.match(wideText, /数据库 \/ 资源/);
  assert.match(wideText, /最近事件/);
  assert.match(wideText, /AI 求助：AI 已回复/);
  assert.match(wideText, /\[O\] 打开网页/);
  assert.match(wideText, /\[M\] MCP 管理/);
  assert.match(wideText, /\[Q\] 安全退出/);
  assert.ok(wideLines[0]!.includes('╭') && wideLines[wideLines.length - 1]!.includes('╰'));

  const narrow = makeSnapshot({ columns: 48, rows: 22, color: false });
  const narrowLines = buildTuiFrame(narrow);
  assert.ok(narrowLines.length <= narrow.rows, `窄屏帧行数 ${narrowLines.length} 超过终端高度 ${narrow.rows}`);
  for (const line of narrowLines) {
    assert.equal(displayWidth(line), 48, `窄屏行宽不一致：${stripAnsi(line)}`);
    assert.equal(line.includes('\x1b['), false, 'color=false 时不应包含 ANSI 序列');
  }
  const narrowText = narrowLines.join('\n');
  assert.match(narrowText, /MCP 管理/);
  assert.match(narrowText, /\[Q\] 退出/);
  assert.equal(narrowLines[0]!.startsWith('╭'), true);
});

test('shouldUseTui：TTY 与 MISTAKEBOOK_TUI 开关判断', () => {
  const ttyOut = { isTTY: true } as unknown as NodeJS.WriteStream;
  const ttyIn = { isTTY: true } as unknown as NodeJS.ReadStream;
  const pipeOut = { isTTY: false } as unknown as NodeJS.WriteStream;
  const pipeIn = { isTTY: false } as unknown as NodeJS.ReadStream;

  assert.equal(shouldUseTui({ stdout: ttyOut, stdin: ttyIn, env: {} }), true);
  assert.equal(shouldUseTui({ stdout: pipeOut, stdin: ttyIn, env: {} }), false);
  assert.equal(shouldUseTui({ stdout: ttyOut, stdin: pipeIn, env: {} }), false);
  assert.equal(shouldUseTui({ stdout: ttyOut, stdin: ttyIn, env: { MISTAKEBOOK_TUI: '0' } }), false);
  assert.equal(shouldUseTui({ stdout: ttyOut, stdin: ttyIn, env: { MISTAKEBOOK_TUI: '1' } }), true);
  assert.equal(shouldUseTui({ stdout: pipeOut, stdin: pipeIn, env: { MISTAKEBOOK_TUI: '1' } }), false);
  assert.equal(shouldUseTui({ stdout: ttyOut, stdin: pipeIn, env: { MISTAKEBOOK_TUI: '1' } }), true);
  assert.equal(shouldUseTui({ stdout: ttyOut, stdin: ttyIn, env: { TERM: 'dumb' } }), false);
});

test('EventBus.observe：不依赖 SSE 客户端接收广播，并支持取消订阅', () => {
  const bus = new EventBus(60_000);
  const seen: Array<{ type: string; payload: unknown }> = [];
  const unsubscribe = bus.observe((event) => {
    seen.push({ type: event.type, payload: event.payload });
  });
  assert.equal(bus.broadcast('ui:navigate', { page: 'mcp' }), 0);
  assert.equal(seen.length, 1);
  assert.deepEqual(seen[0], { type: 'ui:navigate', payload: { page: 'mcp' } });

  unsubscribe();
  bus.broadcast('ui:apply-filters', {});
  assert.equal(seen.length, 1);
  bus.closeAll();
});

test('startTui：渲染仪表盘、响应 O/M/R/Q 快捷键并在 stop 时恢复终端', async () => {
  const stdoutEmitter = new EventEmitter() as unknown as NodeJS.WriteStream & EventEmitter;
  const output: string[] = [];
  Object.assign(stdoutEmitter, {
    isTTY: true,
    columns: 100,
    rows: 30,
    write: (chunk: string): boolean => {
      output.push(chunk);
      return true;
    },
  });

  const stdinEmitter = new EventEmitter() as unknown as NodeJS.ReadStream & EventEmitter;
  const rawModes: boolean[] = [];
  let resumed = false;
  let paused = false;
  Object.assign(stdinEmitter, {
    isTTY: true,
    setRawMode: (mode: boolean): void => {
      rawModes.push(mode);
    },
    setEncoding: (): void => {},
    resume: (): void => {
      resumed = true;
    },
    pause: (): void => {
      paused = true;
    },
  });

  const openedUrls: string[] = [];
  let shutdownCalls = 0;
  const bus = new EventBus(60_000);
  const runtime = {
    config: {
      dataDir: '/tmp/mistakebook-test/data',
      dbPath: '/tmp/mistakebook-test/data/mistakes.db',
      backupsDir: '/tmp/mistakebook-test/data/backups',
      configPath: '/tmp/mistakebook-test/data/config.json',
      port: 3210,
      host: '127.0.0.1',
      mcpToken: 'x'.repeat(43),
      backupRetention: 20,
      autoOpenBrowser: false,
    },
    dbHandle: {
      get: () => ({
        prepare: () => ({
          get: () => ({
            active_questions: 2,
            deleted_questions: 1,
            pending_ai: 0,
            asset_count: 3,
            asset_bytes: 1024,
          }),
        }),
      }),
    },
    events: bus,
    startedAt: new Date().toISOString(),
    listeningPort: 3210,
  } as unknown as AppRuntime;

  const tui = startTui({
    runtime,
    skillPath: '/tmp/mistakebook-test/skills/mistake-book/SKILL.md',
    baseUrl: 'http://127.0.0.1:3210',
    onOpenBrowser: (url) => openedUrls.push(url),
    onShutdown: () => {
      shutdownCalls += 1;
    },
    stdout: stdoutEmitter,
    stdin: stdinEmitter,
    env: { TERM: 'xterm-256color' },
    refreshIntervalMs: 60_000,
  });

  assert.equal(tui.enabled, true);
  assert.equal(rawModes[0], true);
  assert.equal(resumed, true);
  let rendered = output.join('');
  assert.ok(rendered.includes('\x1b[?1049h'), '应进入备用屏幕');
  assert.ok(rendered.includes('\x1b[?25l'), '应隐藏光标');
  assert.match(stripAnsi(rendered), /MistakeBook v0\.1\.0/);
  assert.match(stripAnsi(rendered), /http:\/\/127\.0\.0\.1:3210\/mcp-manage/);

  stdinEmitter.emit('data', 'o');
  stdinEmitter.emit('data', 'm');
  stdinEmitter.emit('data', 'r');
  assert.deepEqual(openedUrls, ['http://127.0.0.1:3210', 'http://127.0.0.1:3210/mcp-manage']);

  // 业务事件通过 EventBus 进入活动流，并触发节流重绘（60ms）
  bus.broadcast('ui:navigate', { page: 'mcp' });
  await new Promise((resolve) => setTimeout(resolve, 110));
  rendered = output.join('');
  assert.match(stripAnsi(rendered), /AI 指令：切换页面 → mcp/);

  stdinEmitter.emit('data', 'q');
  assert.equal(shutdownCalls, 1);

  tui.stop();
  const finalOutput = output.join('');
  assert.ok(finalOutput.includes('\x1b[?25h') && finalOutput.includes('\x1b[?1049l'), 'stop 应恢复光标并离开备用屏幕');
  assert.equal(rawModes[rawModes.length - 1], false);
  assert.equal(paused, true);

  // stop 后不再响应按键与事件
  stdinEmitter.emit('data', 'o');
  assert.deepEqual(openedUrls, ['http://127.0.0.1:3210', 'http://127.0.0.1:3210/mcp-manage']);
  bus.closeAll();
});
