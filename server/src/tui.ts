import { readdirSync, statSync } from 'node:fs';
import {
  APP_NAME,
  APP_VERSION,
  MCP_LEGACY_VERSIONS,
  MCP_MODERN_VERSIONS,
} from '../../shared/version.ts';
import { isPackagedSea } from './paths.ts';
import type { BusEvent } from './realtime/event-bus.ts';
import type { AppRuntime } from './runtime.ts';

export type TuiLogLevel = 'info' | 'ok' | 'warn' | 'error';

export interface TuiEventLine {
  time: string;
  text: string;
  level: TuiLogLevel;
}

export interface TuiStats {
  activeQuestions: number;
  deletedQuestions: number;
  pendingAi: number;
  sseClients: number;
  assetCount: number;
  assetBytes: number;
  dbBytes: number;
  backupCount: number;
}

export interface TuiSnapshot {
  appName: string;
  version: string;
  runtimeMode: string;
  webUrl: string;
  mcpUrl: string;
  mcpManageUrl: string;
  dataDir: string;
  skillPath: string;
  configPath: string;
  protocolText: string;
  tokenHint: string;
  uptimeSec: number;
  stats: TuiStats;
  events: TuiEventLine[];
  columns: number;
  rows: number;
  color: boolean;
}

export interface TuiController {
  readonly enabled: true;
  addActivity(text: string, level?: TuiLogLevel): void;
  stop(): void;
}

export interface StartTuiOptions {
  runtime: AppRuntime;
  skillPath: string;
  baseUrl: string;
  onOpenBrowser: (url: string) => void;
  onShutdown: () => void;
  stdout?: NodeJS.WriteStream;
  stdin?: NodeJS.ReadStream;
  env?: NodeJS.ProcessEnv;
  refreshIntervalMs?: number;
}

export interface ShouldUseTuiOptions {
  stdout?: Pick<NodeJS.WriteStream, 'isTTY'>;
  stdin?: Pick<NodeJS.ReadStream, 'isTTY'>;
  env?: NodeJS.ProcessEnv;
}

/** 判断是否启用现代 TUI：默认 auto（stdout 与 stdin 均为 TTY 且非 dumb 终端）；MISTAKEBOOK_TUI=0/1 可显式开关 */
export function shouldUseTui(options: ShouldUseTuiOptions = {}): boolean {
  const stdout = options.stdout ?? process.stdout;
  const stdin = options.stdin ?? process.stdin;
  const env = options.env ?? process.env;
  const mode = (env.MISTAKEBOOK_TUI ?? 'auto').trim().toLowerCase();
  if (['0', 'false', 'off', 'no', 'plain'].includes(mode)) return false;
  if (!stdout.isTTY) return false;
  if (['1', 'true', 'on', 'yes'].includes(mode)) return true;
  if (!stdin.isTTY) return false;
  if ((env.TERM ?? '').toLowerCase() === 'dumb') return false;
  return true;
}

// ── ANSI / 显示宽度工具（中文全角字符按 2 列计算，保证框线对齐） ────────────

const ANSI_PATTERN = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;

export function stripAnsi(text: string): string {
  return text.replace(ANSI_PATTERN, '');
}

function codePointWidth(codePoint: number): number {
  if (codePoint === 0) return 0;
  if (codePoint < 32 || (codePoint >= 0x7f && codePoint < 0xa0)) return 0;
  if (codePoint >= 0x0300 && codePoint <= 0x036f) return 0;
  if (
    (codePoint >= 0x1100 && codePoint <= 0x115f) ||
    codePoint === 0x2329 ||
    codePoint === 0x232a ||
    (codePoint >= 0x2e80 && codePoint <= 0xa4cf && codePoint !== 0x303f) ||
    (codePoint >= 0xac00 && codePoint <= 0xd7a3) ||
    (codePoint >= 0xf900 && codePoint <= 0xfaff) ||
    (codePoint >= 0xfe10 && codePoint <= 0xfe19) ||
    (codePoint >= 0xfe30 && codePoint <= 0xfe6f) ||
    (codePoint >= 0xff00 && codePoint <= 0xff60) ||
    (codePoint >= 0xffe0 && codePoint <= 0xffe6) ||
    (codePoint >= 0x1f300 && codePoint <= 0x1faff) ||
    (codePoint >= 0x20000 && codePoint <= 0x3fffd)
  ) {
    return 2;
  }
  return 1;
}

export function displayWidth(text: string): number {
  let width = 0;
  for (const char of stripAnsi(text)) {
    width += codePointWidth(char.codePointAt(0) ?? 0);
  }
  return width;
}

function paint(text: string, codes: string, color: boolean): string {
  return color ? `\x1b[${codes}m${text}\x1b[0m` : text;
}

function clipText(text: string, maxWidth: number, color: boolean): string {
  if (maxWidth <= 0) return '';
  if (displayWidth(text) <= maxWidth) return text;
  const budget = Math.max(0, maxWidth - 1);
  let out = '';
  let used = 0;
  let index = 0;
  let sawAnsi = false;
  const ansiPrefix = /^\x1b\[[0-9;?]*[ -/]*[@-~]/;
  while (index < text.length) {
    const rest = text.slice(index);
    const ansi = rest.match(ansiPrefix);
    if (ansi) {
      out += ansi[0];
      sawAnsi = true;
      index += ansi[0].length;
      continue;
    }
    const codePoint = text.codePointAt(index);
    if (codePoint === undefined) break;
    const char = String.fromCodePoint(codePoint);
    const charWidth = codePointWidth(codePoint);
    if (used + charWidth > budget) break;
    out += char;
    used += charWidth;
    index += char.length;
  }
  return `${out}${sawAnsi && color ? '\x1b[0m' : ''}…`;
}

function fitText(text: string, width: number, color: boolean): string {
  const clipped = clipText(text, width, color);
  return clipped + ' '.repeat(Math.max(0, width - displayWidth(clipped)));
}

function truncateMiddle(text: string, maxWidth: number): string {
  if (maxWidth <= 0) return '';
  if (displayWidth(text) <= maxWidth) return text;
  if (maxWidth <= 3) return clipText(text, maxWidth, false);
  const chars = [...text];
  const budget = maxWidth - 1;
  const leftBudget = Math.floor(budget / 2);
  const rightBudget = budget - leftBudget;
  let left = '';
  let leftWidth = 0;
  for (const char of chars) {
    const charWidth = codePointWidth(char.codePointAt(0) ?? 0);
    if (leftWidth + charWidth > leftBudget) break;
    left += char;
    leftWidth += charWidth;
  }
  let right = '';
  let rightWidth = 0;
  for (let index = chars.length - 1; index >= 0; index -= 1) {
    const char = chars[index]!;
    const charWidth = codePointWidth(char.codePointAt(0) ?? 0);
    if (rightWidth + charWidth > rightBudget) break;
    right = char + right;
    rightWidth += charWidth;
  }
  return `${left}…${right}`;
}

function wrapPlainText(text: string, width: number): string[] {
  if (width <= 0) return [''];
  const lines: string[] = [];
  let line = '';
  let lineWidth = 0;
  for (const char of text.replace(/\r?\n/g, ' ')) {
    const charWidth = codePointWidth(char.codePointAt(0) ?? 0);
    if (lineWidth + charWidth > width && line !== '') {
      lines.push(line);
      line = '';
      lineWidth = 0;
    }
    line += char;
    lineWidth += charWidth;
  }
  if (line !== '' || lines.length === 0) lines.push(line);
  return lines;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 100 || unit === 0 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

function formatDuration(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;
  return [hours, minutes, rest].map((part) => String(part).padStart(2, '0')).join(':');
}

function formatClock(date: Date): string {
  return [date.getHours(), date.getMinutes(), date.getSeconds()]
    .map((part) => String(part).padStart(2, '0'))
    .join(':');
}

function joinLeftRight(left: string, right: string, width: number, color: boolean): string {
  const leftWidth = displayWidth(left);
  const rightWidth = displayWidth(right);
  if (leftWidth + rightWidth + 1 <= width) {
    return left + ' '.repeat(width - leftWidth - rightWidth) + right;
  }
  const leftBudget = width - rightWidth - 1;
  if (leftBudget >= 8) return `${clipText(left, leftBudget, color)} ${right}`;
  return clipText(left, width, color);
}

function levelColorCode(level: TuiLogLevel): string {
  if (level === 'ok') return '38;5;114';
  if (level === 'warn') return '38;5;221';
  if (level === 'error') return '38;5;203';
  return '38;5;250';
}

/** 纯函数构建 TUI 帧（便于单测）；每行可见宽度严格等于框宽 */
export function buildTuiFrame(snapshot: TuiSnapshot): string[] {
  const color = snapshot.color;
  const width = Math.max(48, Math.min(Math.floor(snapshot.columns || 100), 132));
  const inner = width - 4;

  const border = (text: string): string => paint(text, '38;5;74', color);
  const accent = (text: string): string => paint(text, '1;38;5;117', color);
  const dim = (text: string): string => paint(text, '38;5;245', color);
  const okColor = (text: string): string => paint(text, '38;5;114', color);
  const urlColor = '38;5;117';
  const pathColor = '38;5;252';
  const mutedColor = '38;5;248';

  const line = (content: string): string => border('│ ') + fitText(content, inner, color) + border(' │');
  const divider = (title: string): string => {
    const clipped = clipText(paint(title, '1;38;5;117', color), width - 6, color);
    const titleWidth = displayWidth(clipped);
    const rest = Math.max(1, width - 5 - titleWidth);
    return border('├─ ') + clipped + border(` ${'─'.repeat(rest)}┤`);
  };
  const topBorder = border(`╭${'─'.repeat(width - 2)}╮`);
  const bottomBorder = border(`╰${'─'.repeat(width - 2)}╯`);

  const lines: string[] = [];
  lines.push(topBorder);

  const headerLeft = `${accent(`${snapshot.appName} v${snapshot.version}`)} ${dim('后端控制台')} ${okColor('[运行中]')}`;
  const headerRight = dim(`${snapshot.runtimeMode} · 运行 ${formatDuration(snapshot.uptimeSec)}`);
  lines.push(line(joinLeftRight(headerLeft, headerRight, inner, color)));

  lines.push(divider('连接信息'));
  const accessRows: Array<{ label: string; value: string; valueColor: string }> = [
    { label: '网页端', value: snapshot.webUrl, valueColor: urlColor },
    { label: 'MCP 管理', value: snapshot.mcpManageUrl, valueColor: urlColor },
    { label: 'MCP 端点', value: `${snapshot.mcpUrl} [Streamable HTTP]`, valueColor: urlColor },
    { label: 'MCP 协议', value: snapshot.protocolText, valueColor: mutedColor },
    { label: '数据目录', value: snapshot.dataDir, valueColor: pathColor },
    { label: '技能文件', value: snapshot.skillPath, valueColor: pathColor },
    { label: '配置文件', value: snapshot.configPath, valueColor: pathColor },
    { label: '访问令牌', value: snapshot.tokenHint, valueColor: mutedColor },
  ];
  const labelWidth = 9;
  const valueWidth = Math.max(4, inner - labelWidth - 1);
  for (const row of accessRows) {
    const labelText = paint(
      row.label + ' '.repeat(Math.max(0, labelWidth - displayWidth(row.label))),
      '38;5;109',
      color,
    );
    const valueText = paint(truncateMiddle(row.value, valueWidth), row.valueColor, color);
    lines.push(line(`${labelText} ${valueText}`));
  }

  lines.push(divider('实时指标'));
  const stats = snapshot.stats;
  const cards: Array<{ label: string; value: string }> = [
    { label: '错题 / 回收站', value: `${stats.activeQuestions} / ${stats.deletedQuestions}` },
    { label: 'AI 待处理', value: `${stats.pendingAi}` },
    { label: 'SSE / 备份', value: `${stats.sseClients} / ${stats.backupCount} 份` },
    { label: '数据库 / 资源', value: `${formatBytes(stats.dbBytes)} · ${stats.assetCount} 资源` },
  ];
  const cardColumns = inner >= 86 ? 4 : 2;
  const cardGap = 3;
  const cardWidth = Math.max(8, Math.floor((inner - cardGap * (cardColumns - 1)) / cardColumns));
  const separator = paint(' │ ', '38;5;240', color);
  const statLines: string[] = [];
  for (let rowIndex = 0; rowIndex < cards.length; rowIndex += cardColumns) {
    const rowCards = cards.slice(rowIndex, rowIndex + cardColumns);
    const labelLine = rowCards
      .map((card) => paint(fitText(card.label, cardWidth, false), '38;5;245', color))
      .join(separator);
    const valueLine = rowCards
      .map((card) => paint(fitText(card.value, cardWidth, false), '1;38;5;255', color))
      .join(separator);
    statLines.push(labelLine, valueLine);
  }
  for (const statLine of statLines) lines.push(line(statLine));

  lines.push(divider('最近事件'));
  // 固定部分：顶/头/2 个信息分隔/底/快捷键分隔/快捷键 = 7 行 + 连接信息 8 行 + 指标 statLines 行 + 事件分隔 1 行
  const fixedLines = 7 + accessRows.length + statLines.length + 1;
  const terminalRows = snapshot.rows > 0 ? snapshot.rows : 30;
  const maxActivityLines = Math.max(2, Math.min(8, terminalRows - fixedLines - 1));

  const renderedActivity: string[] = [];
  const events = snapshot.events;
  for (let index = events.length - 1; index >= 0 && renderedActivity.length < maxActivityLines; index -= 1) {
    const event = events[index]!;
    const wrapped = wrapPlainText(`${event.time} ${event.text}`, inner);
    const coloredLines = wrapped.map((part) => paint(part, levelColorCode(event.level), color));
    renderedActivity.unshift(...coloredLines);
  }
  const activityLines = renderedActivity.slice(-maxActivityLines);
  while (activityLines.length < maxActivityLines) activityLines.push('');
  for (const activityLine of activityLines) lines.push(line(activityLine));

  lines.push(divider('快捷键'));
  const compactKeys = inner < 58;
  const keyCap = (key: string): string => paint(`[${key}]`, '1;38;5;117', color);
  const keyParts = compactKeys
    ? [`${keyCap('O')} 网页`, `${keyCap('M')} MCP`, `${keyCap('R')} 刷新`, `${keyCap('Q')} 退出`]
    : [
        `${keyCap('O')} 打开网页`,
        `${keyCap('M')} MCP 管理`,
        `${keyCap('R')} 刷新`,
        `${keyCap('Q')} 安全退出`,
      ];
  lines.push(line(keyParts.join('  ')));
  lines.push(bottomBorder);

  return lines;
}

function describeEvent(event: BusEvent): { text: string; level: TuiLogLevel } {
  const payload = (event.payload ?? null) as Record<string, unknown> | null;
  const actionLabels: Record<string, string> = { no_idea: '没思路', stuck: '卡住了', submit: '提交' };
  const statusLabels: Record<string, string> = {
    pending: '等待 AI 接单',
    processing: 'AI 正在批改',
    answered: 'AI 已回复',
    cancelled: '已取消',
    expired: '已过期',
  };
  switch (event.type) {
    case 'ai-request:created': {
      const request = payload?.request as Record<string, unknown> | undefined;
      const action = typeof request?.action_type === 'string' ? (actionLabels[request.action_type] ?? request.action_type) : '求助';
      const questionId = typeof request?.question_id === 'string' ? request.question_id.slice(0, 8) : '';
      return { text: `新 AI 求助：${action}${questionId ? ` · 题目 ${questionId}…` : ''}`, level: 'info' };
    }
    case 'ai-request:updated': {
      const request = payload?.request as Record<string, unknown> | undefined;
      const status = typeof request?.status === 'string' ? request.status : 'updated';
      const action = typeof request?.action_type === 'string' ? (actionLabels[request.action_type] ?? request.action_type) : '';
      const level: TuiLogLevel =
        status === 'answered' ? 'ok' : status === 'cancelled' || status === 'expired' ? 'warn' : 'info';
      return {
        text: `AI 求助${action ? `「${action}」` : ''}：${statusLabels[status] ?? status}`,
        level,
      };
    }
    case 'ui:navigate':
      return { text: `AI 指令：切换页面 → ${String(payload?.page ?? '?')}`, level: 'ok' };
    case 'ui:apply-filters':
      return { text: 'AI 指令：填入搜索与筛选条件', level: 'ok' };
    case 'ui:load-practice-queue': {
      const count = Array.isArray(payload?.question_ids) ? payload.question_ids.length : 0;
      return { text: `AI 指令：载入做题队列（${count} 题）`, level: 'ok' };
    }
    case 'ui:open-question': {
      const questionId = typeof payload?.question_id === 'string' ? payload.question_id.slice(0, 8) : '';
      return { text: `AI 指令：打开题目${questionId ? ` ${questionId}…` : ''}`, level: 'ok' };
    }
    case 'ui:trigger-export-view': {
      const count = Array.isArray(payload?.question_ids) ? payload.question_ids.length : 0;
      return { text: `AI 指令：送入组卷篮（${count} 题）`, level: 'ok' };
    }
    case 'tags:pending': {
      const action = typeof payload?.action === 'string' ? payload.action : 'updated';
      const approval = payload?.approval as Record<string, unknown> | undefined;
      const name = typeof approval?.proposed_name === 'string' ? `：${approval.proposed_name}` : '';
      return {
        text: `细类确认 ${action === 'created' ? '新申请' : action}${name}`,
        level: 'warn',
      };
    }
    case 'tags:updated':
      return { text: `知识点细类更新（${String(payload?.action ?? 'updated')}）`, level: 'info' };
    case 'data:changed':
      return {
        text: `数据变更：${String(payload?.entity ?? 'data')} / ${String(payload?.action ?? 'changed')}`,
        level: 'info',
      };
    default:
      return { text: `事件：${event.type}`, level: 'info' };
  }
}

function collectStats(runtime: AppRuntime): TuiStats {
  let activeQuestions = 0;
  let deletedQuestions = 0;
  let pendingAi = 0;
  let assetCount = 0;
  let assetBytes = 0;
  try {
    const row = runtime.dbHandle
      .get()
      .prepare(
        `SELECT
          (SELECT COUNT(*) FROM questions WHERE deleted_at IS NULL) AS active_questions,
          (SELECT COUNT(*) FROM questions WHERE deleted_at IS NOT NULL) AS deleted_questions,
          (SELECT COUNT(*) FROM ai_requests WHERE status IN ('pending', 'processing')) AS pending_ai,
          (SELECT COUNT(*) FROM assets) AS asset_count,
          (SELECT COALESCE(SUM(size_bytes), 0) FROM assets) AS asset_bytes`,
      )
      .get() as Record<string, unknown> | undefined;
    if (row) {
      activeQuestions = Number(row.active_questions) || 0;
      deletedQuestions = Number(row.deleted_questions) || 0;
      pendingAi = Number(row.pending_ai) || 0;
      assetCount = Number(row.asset_count) || 0;
      assetBytes = Number(row.asset_bytes) || 0;
    }
  } catch {
    // 数据库关闭中 / 查询异常时保留 0，不影响 TUI
  }

  let dbBytes = 0;
  try {
    dbBytes = statSync(runtime.config.dbPath).size;
  } catch {
    dbBytes = 0;
  }

  let backupCount = 0;
  try {
    backupCount = readdirSync(runtime.config.backupsDir).filter((name) => name.endsWith('.db')).length;
  } catch {
    backupCount = 0;
  }

  return {
    activeQuestions,
    deletedQuestions,
    pendingAi,
    sseClients: runtime.events.clientCount,
    assetCount,
    assetBytes,
    dbBytes,
    backupCount,
  };
}

/** 启动现代终端 TUI 控制台（备选屏幕 + 备用光标 + 原始键盘输入）；stop() 完整恢复终端。 */
export function startTui(options: StartTuiOptions): TuiController {
  const stdout = options.stdout ?? process.stdout;
  const stdin = options.stdin ?? process.stdin;
  const env = options.env ?? process.env;
  const color = !env.NO_COLOR && (env.TERM ?? '').toLowerCase() !== 'dumb';
  const refreshMs = options.refreshIntervalMs ?? 1000;
  const mcpUrl = `${options.baseUrl}/mcp`;
  const mcpManageUrl = `${options.baseUrl}/mcp-manage`;

  const activity: TuiEventLine[] = [];
  let stopped = false;
  let enteredAltScreen = false;
  let refreshTimer: NodeJS.Timeout | null = null;
  let pendingRender: NodeJS.Timeout | null = null;
  let unsubscribe: (() => void) | null = null;
  let removeDataListener: (() => void) | null = null;
  let resizeListener: (() => void) | null = null;
  let rawModeEnabled = false;
  let inputResumed = false;

  const write = (chunk: string): void => {
    try {
      stdout.write(chunk);
    } catch {
      // 终端可能已关闭：忽略写入异常
    }
  };

  const pushActivity = (text: string, level: TuiLogLevel = 'info'): void => {
    activity.push({ time: formatClock(new Date()), text, level });
    if (activity.length > 200) activity.splice(0, activity.length - 200);
  };

  const buildSnapshot = (): TuiSnapshot => {
    const startedMs = Date.parse(options.runtime.startedAt);
    const uptimeSec = Number.isFinite(startedMs) ? Math.max(0, (Date.now() - startedMs) / 1000) : 0;
    return {
      appName: APP_NAME,
      version: APP_VERSION,
      runtimeMode: isPackagedSea() ? 'SEA 单文件' : '开发模式',
      webUrl: options.baseUrl,
      mcpUrl,
      mcpManageUrl,
      dataDir: options.runtime.config.dataDir,
      skillPath: options.skillPath,
      configPath: options.runtime.config.configPath,
      protocolText: `现代 ${MCP_MODERN_VERSIONS.join('/')} · legacy ${MCP_LEGACY_VERSIONS.join('/')}`,
      tokenHint: '已隐藏 · 在「MCP 管理」页复制 Setup Prompt / 配置',
      uptimeSec,
      stats: collectStats(options.runtime),
      events: [...activity],
      columns: stdout.columns ?? 100,
      rows: stdout.rows ?? 30,
      color,
    };
  };

  const render = (): void => {
    if (stopped) return;
    const frame = buildTuiFrame(buildSnapshot());
    write(`\x1b[H${frame.join('\r\n')}\x1b[J`);
  };

  const scheduleRender = (): void => {
    if (stopped || pendingRender) return;
    pendingRender = setTimeout(() => {
      pendingRender = null;
      render();
    }, 60);
    pendingRender.unref?.();
  };

  const stop = (): void => {
    if (stopped) return;
    stopped = true;
    if (refreshTimer) {
      clearInterval(refreshTimer);
      refreshTimer = null;
    }
    if (pendingRender) {
      clearTimeout(pendingRender);
      pendingRender = null;
    }
    try {
      unsubscribe?.();
    } catch {
      // 忽略
    }
    unsubscribe = null;
    try {
      removeDataListener?.();
    } catch {
      // 忽略
    }
    removeDataListener = null;
    if (resizeListener) {
      try {
        stdout.removeListener?.('resize', resizeListener);
      } catch {
        // 忽略
      }
      resizeListener = null;
    }
    if (rawModeEnabled) {
      try {
        stdin.setRawMode?.(false);
      } catch {
        // 忽略
      }
      rawModeEnabled = false;
    }
    if (inputResumed) {
      try {
        stdin.pause?.();
      } catch {
        // 忽略
      }
      inputResumed = false;
    }
    if (enteredAltScreen) {
      write('\x1b[0m\x1b[?25h\x1b[?1049l');
      enteredAltScreen = false;
    }
  };

  // 进入备用屏幕、隐藏光标并清屏
  write('\x1b[?1049h\x1b[?25l\x1b[2J\x1b[H');
  enteredAltScreen = true;

  pushActivity('TUI 控制台就绪 · 按 O 打开网页 / M 打开 MCP 管理 / Q 安全退出', 'info');

  unsubscribe = options.runtime.events.observe((event) => {
    if (stopped) return;
    const summary = describeEvent(event);
    pushActivity(summary.text, summary.level);
    scheduleRender();
  });

  const onResize = (): void => render();
  if (typeof stdout.on === 'function') {
    stdout.on('resize', onResize);
    resizeListener = onResize;
  }

  const onInputData = (chunk: string | Buffer): void => {
    if (stopped) return;
    const text = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
    for (const char of text) {
      if (char === '\u0003') {
        pushActivity('收到 Ctrl+C，正在安全关闭数据库连接…', 'warn');
        render();
        options.onShutdown();
        return;
      }
      const key = char.toLowerCase();
      if (key === 'q') {
        pushActivity('正在安全关闭服务…', 'warn');
        render();
        options.onShutdown();
        return;
      }
      if (key === 'o') {
        pushActivity(`正在打开网页端：${options.baseUrl}`, 'ok');
        options.onOpenBrowser(options.baseUrl);
        scheduleRender();
      } else if (key === 'm') {
        pushActivity(`正在打开 MCP 管理页：${mcpManageUrl}`, 'ok');
        options.onOpenBrowser(mcpManageUrl);
        scheduleRender();
      } else if (key === 'r') {
        pushActivity('已刷新面板与指标', 'info');
        scheduleRender();
      }
    }
  };

  if (stdin.isTTY && typeof stdin.setRawMode === 'function' && typeof stdin.on === 'function') {
    try {
      stdin.setRawMode(true);
      rawModeEnabled = true;
    } catch {
      rawModeEnabled = false;
    }
    if (typeof stdin.setEncoding === 'function') stdin.setEncoding('utf8');
    if (typeof stdin.resume === 'function') {
      stdin.resume();
      inputResumed = true;
    }
    stdin.on('data', onInputData);
    removeDataListener = () => {
      stdin.removeListener?.('data', onInputData);
    };
  }

  render();
  refreshTimer = setInterval(() => render(), refreshMs);
  refreshTimer.unref?.();

  return {
    enabled: true,
    addActivity(text: string, level: TuiLogLevel = 'info'): void {
      if (stopped) return;
      pushActivity(text, level);
      scheduleRender();
    },
    stop,
  };
}
