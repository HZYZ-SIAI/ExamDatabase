import { APP_NAME, APP_VERSION } from '../../../shared/version.ts';

export interface McpClientConfigBundle {
  endpoint: string;
  /** 含实际 Bearer token，供本机网页端“复制即用” */
  token: string;
  vscode_portable: Record<string, unknown>;
  vscode_editor_managed: Record<string, unknown>;
  commandcode_config: Record<string, unknown>;
  commandcode_cli: string;
  opencode_config: Record<string, unknown>;
  skill_paths: Record<string, string>;
  notes: string[];
}

function clientHost(host: string): string {
  return host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host;
}

/**
 * 生成 VS Code / Command Code / OpenCode 三端的即抄即用 MCP 配置示例。
 * 格式依据：
 *   - VS Code（2026 Copilot 便携格式 `.mcp.json` / `~/.copilot/mcp-config.json`）：顶层 mcpServers，type: http；
 *     旧编辑器托管 `.vscode/mcp.json` 使用 servers。
 *   - Command Code：`.mcp.json` / `~/.commandcode/mcp.json` 的 mcpServers + transport: http（type 为别名）。
 *   - OpenCode v2：`opencode.json` 的 mcp.servers.<name>，type: remote + headers，oauth: false。
 */
export function buildMcpClientConfigs(input: {
  host: string;
  port: number;
  mcpToken: string;
}): McpClientConfigBundle {
  const host = clientHost(input.host);
  const endpoint = `http://${host}:${input.port}/mcp`;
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

  return {
    endpoint,
    token: input.mcpToken,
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
      '技能文件：复制 exe 同目录 skills/mistake-book/SKILL.md 到上述 skill_paths 对应位置。',
    ],
  };
}
