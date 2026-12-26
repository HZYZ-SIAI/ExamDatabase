import { APP_NAME, APP_VERSION } from '../../../shared/version.ts';

export interface McpSetupPrompts {
  generic: string;
  vscode: string;
  commandcode: string;
  opencode: string;
}

export interface McpClientConfigBundle {
  endpoint: string;
  /** 含实际 Bearer token，供本机网页端“复制即用” */
  token: string;
  web_url: string;
  mcp_manage_url: string;
  skill_url: string;
  skill_source_path: string;
  /** 一键 Setup Prompt：发给 AI，让 AI 自行配置 MCP、安装/阅读技能并验证连接 */
  setup_prompts: McpSetupPrompts;
  vscode_portable: Record<string, unknown>;
  vscode_editor_managed: Record<string, unknown>;
  commandcode_config: Record<string, unknown>;
  commandcode_cli: string;
  opencode_config: Record<string, unknown>;
  skill_paths: Record<string, string>;
  notes: string[];
}

export interface BuildMcpClientConfigsInput {
  host: string;
  port: number;
  mcpToken: string;
  /** 当前机器上 SKILL.md 的实际路径（SEA 模式下为 exe 同目录释放位置）；不传则使用占位路径 */
  skillFilePath?: string;
}

function clientHost(host: string): string {
  return host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host;
}

function fenced(language: string, content: string): string {
  return [`\`\`\`${language}`, content, '\`\`\`'].join('\n');
}

function buildSetupPrompt(args: {
  targetLabel: string;
  endpoint: string;
  token: string;
  webUrl: string;
  mcpManageUrl: string;
  skillUrl: string;
  skillFilePath: string;
  clientSection: string;
  skillTargets: string[];
}): string {
  const lines: string[] = [
    '你是我的 AI 编程/桌面助手。请直接在本机完成 MistakeBook 的 MCP 接入、技能安装与连通性验证，不要只给出操作说明。',
    '',
    '## 0. 服务信息（MistakeBook 已在本机运行）',
    '- 服务名：mistake-book（MCP Streamable HTTP，无状态模式）',
    `- MCP 端点：${args.endpoint}`,
    `- 鉴权请求头：Authorization: Bearer ${args.token}`,
    '- 协议兼容：优先按客户端默认自动探测（2026-07-28 无状态协议：server/discover + 每请求 _meta；同时兼容 2025-11-25 legacy：initialize 握手）',
    `- 网页端：${args.webUrl}/`,
    `- MCP 管理页：${args.mcpManageUrl}`,
    `- 技能文件在线原文（Markdown）：${args.skillUrl}`,
    `- 技能文件本地路径：${args.skillFilePath}`,
    '',
    '## 1. 阅读并安装技能（SKILL.md）',
    `1) 先完整阅读技能文件：优先读取本地 \`${args.skillFilePath}\`；若无法访问本地文件，则 HTTP GET \`${args.skillUrl}\` 获取全文。`,
    '2) 将技能安装/更新到以下位置（目录不存在则创建，覆盖同名旧版本）：',
    ...args.skillTargets.map((target) => `   - \`${target}\``),
    '3) 必须遵守技能中的铁律：录题/打标签前先调用 list_knowledge_tags 优先匹配已有细类；严禁自创同义细类或新建/修改大类（确需新增细类必须先向用户说明理由并获明确允许）；做题三按钮策略（没思路不泄露答案、卡住了先看批注与草稿、提交才给批改与掌握度建议）；只允许软删除；不泄露 mcpToken、不直接改数据库文件。',
    '',
    `## 2. 配置 MCP 客户端（${args.targetLabel}）`,
    args.clientSection,
    '',
    '## 3. 验证连接与工具',
    `1) 先确认服务在线：GET \`${args.webUrl}/api/health\` 应返回 ok: true（如失败，请提示用户启动 MistakeBook.exe 或检查端口）。`,
    '2) 让客户端重新加载/重启 MCP 连接（按当前客户端实际方式：重载 MCP 服务器、重启会话或重新打开窗口）。',
    '3) 调用 server/discover（2026-07-28）或 initialize（2025-11-25 legacy）完成握手；随后 tools/list 应列出 19 个工具（包含 search_questions、list_knowledge_tags、wait_next_help_request 等）。',
    '4) 实际调用一次只读 MCP 工具验证：如 get_stats，以及 list_knowledge_tags(subject: "数学") 或 search_questions；确认能返回数据。',
    '5) 排障：401 Unauthorized → 核对 Authorization 头中的 Bearer token 与 data/config.json 的 mcpToken 是否一致（注意环境变量 MISTAKEBOOK_MCP_TOKEN 可能覆盖）；ECONNREFUSED → 服务未启动或端口改动；客户端不识别无状态协议 → 切换 legacy / 手动 initialize。',
    '',
    '## 4. 安全边界',
    '- 令牌只能写入本机私有/用户级配置；不要写入代码、日志、聊天回复或提交到公开仓库。',
    '- 完成配置与技能安装后，不要修改 MistakeBook 的 data/ 数据库或 data/config.json。',
    '',
    '## 5. 完成后请汇报',
    '- 你新建/修改的 MCP 配置文件路径（或执行的 CLI 命令）；',
    '- SKILL.md 安装路径；',
    '- MCP 握手、tools/list 工具数量与只读工具调用结果概要。',
  ];
  return lines.join('\n');
}

/**
 * 生成 VS Code / Command Code / OpenCode 三端的即抄即用 MCP 配置示例与一键 Setup Prompt。
 * 格式依据：
 *   - VS Code（2026 Copilot 便携格式 `.mcp.json` / `~/.copilot/mcp-config.json`）：顶层 mcpServers，type: http；
 *     旧编辑器托管 `.vscode/mcp.json` 使用 servers。
 *   - Command Code：`.mcp.json` / `~/.commandcode/mcp.json` 的 mcpServers + transport: http（type 为别名）。
 *   - OpenCode v2：`opencode.json` 的 mcp.servers.<name>，type: remote + headers，oauth: false。
 */
export function buildMcpClientConfigs(input: BuildMcpClientConfigsInput): McpClientConfigBundle {
  const host = clientHost(input.host);
  const webUrl = `http://${host}:${input.port}`;
  const endpoint = `${webUrl}/mcp`;
  const mcpManageUrl = `${webUrl}/mcp-manage`;
  const skillUrl = `${webUrl}/api/skill`;
  const skillFilePath =
    input.skillFilePath && input.skillFilePath.trim() !== ''
      ? input.skillFilePath
      : '<MistakeBook.exe 同目录>/skills/mistake-book/SKILL.md';
  const authorization = `Bearer ${input.mcpToken}`;
  const serverName = 'mistake-book';

  const vscodePortable = {
    mcpServers: {
      [serverName]: {
        type: 'http',
        url: endpoint,
        headers: { Authorization: authorization },
        tools: ['*'],
      },
    },
  };

  const vscodeEditorManaged = {
    servers: {
      [serverName]: {
        type: 'http',
        url: endpoint,
        headers: { Authorization: authorization },
      },
    },
  };

  const commandcodeConfig = {
    mcpServers: {
      [serverName]: {
        transport: 'http',
        enabled: true,
        url: endpoint,
        headers: { Authorization: authorization },
      },
    },
  };

  const commandcodeCli = `cmd mcp add --scope user --transport http ${serverName} ${endpoint} --header "Authorization: ${authorization}"`;

  const opencodeConfig = {
    $schema: 'https://opencode.ai/config.json',
    mcp: {
      servers: {
        [serverName]: {
          type: 'remote',
          url: endpoint,
          oauth: false,
          headers: { Authorization: authorization },
        },
      },
    },
  };

  const vscodeSection = [
    '请把下面的 VS Code Copilot 便携格式配置合并到当前工作区根目录 `.mcp.json`（若文件已存在，只合并 `mcpServers` 中的 `mistake-book`，不要覆盖其他服务器）；也可以写入用户级 `~/.copilot/mcp-config.json`：',
    fenced('json', JSON.stringify(vscodePortable, null, 2)),
    '如果当前工作区使用旧版编辑器托管配置，则改用以下 `servers` 格式合并到 `.vscode/mcp.json`：',
    fenced('json', JSON.stringify(vscodeEditorManaged, null, 2)),
    '完成后在 VS Code 中重新加载 MCP 服务器 / 重开 Copilot Chat，使配置生效。',
  ].join('\n');

  const commandcodeSection = [
    '方式 A（推荐）：直接在本机终端执行以下命令把服务器加入用户级配置：',
    fenced('bash', commandcodeCli),
    '方式 B：把以下 JSON 合并到项目根 `.mcp.json` 或用户级 `~/.commandcode/mcp.json` 的 `mcpServers`：',
    fenced('json', JSON.stringify(commandcodeConfig, null, 2)),
    '完成后可用 `cmd mcp list` 或在会话内输入 `/mcp` 检查连接状态。',
  ].join('\n');

  const opencodeSection = [
    '请把以下配置合并进 `opencode.json`（项目根目录或用户级全局配置，若已存在则只合并 `mcp.servers` 中的 `mistake-book`）：',
    fenced('json', JSON.stringify(opencodeConfig, null, 2)),
    '`type` 必须是 `remote`、`oauth` 必须为 `false`（使用纯 Bearer 头鉴权）；OpenCode 默认 `protocol: auto` 会先探测 server/discover（2026-07-28），本服务已支持，无需改成 legacy。',
    '完成后可执行 `opencode mcp list` 确认连接状态。',
  ].join('\n');

  const genericSection = [
    '先判断你当前所在的 AI 客户端环境，并按对应方式写入（若无法判断，优先在工作区根 `.mcp.json` 写入 VS Code 兼容的 `mcpServers` 格式，或向用户说明需要哪种客户端）：',
    '**VS Code（Copilot 便携格式）** → 工作区根 `.mcp.json` 或 `~/.copilot/mcp-config.json`：',
    fenced('json', JSON.stringify(vscodePortable, null, 2)),
    '（若使用旧版编辑器托管配置，则把以下 `servers` 格式合并进 `.vscode/mcp.json`：）',
    fenced('json', JSON.stringify(vscodeEditorManaged, null, 2)),
    '**Command Code** → 项目根 `.mcp.json` 或用户级 `~/.commandcode/mcp.json`：',
    fenced('json', JSON.stringify(commandcodeConfig, null, 2)),
    '或直接执行命令：',
    fenced('bash', commandcodeCli),
    '**OpenCode** → 合并进 `opencode.json`：',
    fenced('json', JSON.stringify(opencodeConfig, null, 2)),
  ].join('\n');

  const promptBase = {
    endpoint,
    token: input.mcpToken,
    webUrl,
    mcpManageUrl,
    skillUrl,
    skillFilePath,
  };

  const setupPrompts: McpSetupPrompts = {
    generic: buildSetupPrompt({
      ...promptBase,
      targetLabel: '自动识别客户端',
      clientSection: genericSection,
      skillTargets: [
        '~/.agents/skills/mistake-book/SKILL.md（VS Code / OpenCode）',
        '~/.commandcode/skills/mistake-book/SKILL.md（Command Code）',
      ],
    }),
    vscode: buildSetupPrompt({
      ...promptBase,
      targetLabel: 'VS Code',
      clientSection: vscodeSection,
      skillTargets: ['~/.agents/skills/mistake-book/SKILL.md'],
    }),
    commandcode: buildSetupPrompt({
      ...promptBase,
      targetLabel: 'Command Code',
      clientSection: commandcodeSection,
      skillTargets: ['~/.commandcode/skills/mistake-book/SKILL.md'],
    }),
    opencode: buildSetupPrompt({
      ...promptBase,
      targetLabel: 'OpenCode',
      clientSection: opencodeSection,
      skillTargets: ['~/.agents/skills/mistake-book/SKILL.md'],
    }),
  };

  return {
    endpoint,
    token: input.mcpToken,
    web_url: webUrl,
    mcp_manage_url: mcpManageUrl,
    skill_url: skillUrl,
    skill_source_path: skillFilePath,
    setup_prompts: setupPrompts,
    vscode_portable: vscodePortable,
    vscode_editor_managed: vscodeEditorManaged,
    commandcode_config: commandcodeConfig,
    commandcode_cli: commandcodeCli,
    opencode_config: opencodeConfig,
    skill_paths: {
      vscode_opencode: '~/.agents/skills/mistake-book/SKILL.md',
      commandcode: '~/.commandcode/skills/mistake-book/SKILL.md',
      bundled_copy: '<MistakeBook.exe 同目录>/skills/mistake-book/SKILL.md',
    },
    notes: [
      `${APP_NAME} v${APP_VERSION} 的 MCP 端点：${endpoint}（Streamable HTTP，无状态，同时兼容 2026-07-28 与 2025-11-25 legacy initialize）`,
      '请求必须携带 Authorization: Bearer <mcpToken>；令牌保存在 data/config.json 的 mcpToken 字段（本接口已代为填入，可直接复制）。',
      'VS Code：把 vscode_portable 粘贴到工作区根 .mcp.json 或用户级 ~/.copilot/mcp-config.json；旧版编辑器托管配置用 vscode_editor_managed 写入 .vscode/mcp.json。',
      'Command Code：把 commandcode_config 写入项目根 .mcp.json 或用户级 ~/.commandcode/mcp.json，或直接执行 commandcode_cli。',
      'OpenCode：把 opencode_config 合并进 opencode.json。OpenCode 默认会先用 server/discover 探测 2026-07-28，本服务已支持，无需设置 protocol: legacy。',
      '技能文件：复制 exe 同目录 skills/mistake-book/SKILL.md 到上述 skill_paths 对应位置；也可通过 GET /api/skill 获取在线原文（www 页面「MCP 管理」提供一键 Setup Prompt，可交给 AI 自动配置并阅读技能）。',
    ],
  };
}
