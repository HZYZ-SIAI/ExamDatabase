# 三端 MCP 客户端配置（VS Code / Command Code / OpenCode）

MistakeBook 通过 **MCP Streamable HTTP（无状态）** 暴露工具，端点默认为：

```text
http://127.0.0.1:3210/mcp
```

- 端口以 `data/config.json` 的 `port` 为准（或环境变量 `MISTAKEBOOK_PORT`）。
- 鉴权：每个请求都必须携带 `Authorization: Bearer <mcpToken>`；`mcpToken` 在 `data/config.json` 中（首次启动自动生成 43 位随机串）。
- 协议兼容：同时支持 **2026-07-28**（无状态 `_meta` + `server/discover` + 请求头校验）与 **2025-11-25 legacy**（`initialize` 握手）。OpenCode 默认先用 `server/discover` 探测 2026-07-28，本服务已支持，无需额外设置。
- **省事做法**：打开 MistakeBook 网页端左侧 **「MCP 管理」** 页（`/mcp-manage`），或在本机请求 `GET http://127.0.0.1:3210/api/mcp/clients`：会返回**已填入真实端口与令牌**的三端配置 JSON（`vscode_portable` / `vscode_editor_managed` / `commandcode_config` / `commandcode_cli` / `opencode_config`）、一键 `setup_prompts`（`generic` / `vscode` / `commandcode` / `opencode`）、`skill_url` 与 `skill_source_path`，可直接整段复制。

> 下面的示例中 `<mcpToken>` 需要替换为 `data/config.json` 里的真实令牌。不要把令牌提交到公开仓库。

## 0. 一键 Setup Prompt（推荐：把提示词发给 AI，让 AI 自行配置）

「MCP 管理」页顶部提供 **快速配置提示词（Setup Prompt）**：选择目标客户端（通用 AI / VS Code / Command Code / OpenCode）→ 点击代码块右上角复制 → 直接发给你的 AI 助手即可。提示词已内嵌当前真实端口、`mcpToken`、技能在线地址（`GET /api/skill`）、本机 `SKILL.md` 路径与对应客户端配置 JSON，并要求 AI：

1. **阅读并安装技能**：读取本机 `skills/mistake-book/SKILL.md`（或 `GET /api/skill` 在线原文），安装到 `~/.agents/skills/mistake-book/SKILL.md`（VS Code / OpenCode）或 `~/.commandcode/skills/mistake-book/SKILL.md`（Command Code），遵守知识点铁律 / 三按钮策略 / 安全边界；
2. **写入 MCP 配置**：按目标客户端写入 `.mcp.json` / `~/.copilot/mcp-config.json` / `.vscode/mcp.json` / `~/.commandcode/mcp.json` / `opencode.json`（或执行 `cmd mcp add`）；
3. **验证连接**：调用 `server/discover`（2026-07-28）或 `initialize`（legacy）、`tools/list`（应为 19 个工具）以及只读工具（如 `get_stats`、`list_knowledge_tags(subject:"数学")`）确认可用；
4. **汇报结果**：写出修改过的配置路径、技能安装位置与连通性探测结果。

- API 字段：`GET /api/mcp/clients` 的 `setup_prompts.generic / .vscode / .commandcode / .opencode`。
- 技能原文（`text/markdown`）：`GET /api/skill`。
- 令牌安全：Setup Prompt 与配置示例均含 Bearer Token，仅复制到信任的本地 AI 客户端，切勿公开分享或提交到仓库。

---

## 1. VS Code

### 1.1 Copilot 便携格式（推荐，2026 当前默认）

写入工作区根 `.mcp.json` 或用户级 `~/.copilot/mcp-config.json`（`$COPILOT_HOME/mcp-config.json`）：

```json
{
  "mcpServers": {
    "mistake-book": {
      "type": "http",
      "url": "http://127.0.0.1:3210/mcp",
      "headers": {
        "Authorization": "Bearer <mcpToken>"
      },
      "tools": ["*"]
    }
  }
}
```

### 1.2 旧版编辑器托管格式（`.vscode/mcp.json`，Local harness，已进入弃用期）

仅当你的 VS Code 仍在使用旧 Local harness / 编辑器托管配置时使用：

```json
{
  "servers": {
    "mistake-book": {
      "type": "http",
      "url": "http://127.0.0.1:3210/mcp",
      "headers": {
        "Authorization": "Bearer <mcpToken>"
      }
    }
  }
}
```

### 技能文件

把 `skills/mistake-book/SKILL.md` 复制到：

```text
~/.agents/skills/mistake-book/SKILL.md
```

---

## 2. Command Code

### 2.1 配置文件

写入项目根 `.mcp.json`（project scope）、`~/.commandcode/mcp.json`（user scope），或 `~/.commandcode/projects/<slug>/mcp.json`（local scope，默认）：

```json
{
  "mcpServers": {
    "mistake-book": {
      "transport": "http",
      "enabled": true,
      "url": "http://127.0.0.1:3210/mcp",
      "headers": {
        "Authorization": "Bearer <mcpToken>"
      }
    }
  }
}
```

> Command Code 的配置 schema 使用 `transport: "http"`（`type` 是其别名）；`enabled` 可省略默认为启用。

### 2.2 命令行添加（等价写法）

```bash
cmd mcp add --scope user --transport http mistake-book http://127.0.0.1:3210/mcp \
  --header "Authorization: Bearer <mcpToken>"
```

或使用 JSON 形式：

```bash
cmd mcp add-json mistake-book '{"type":"http","url":"http://127.0.0.1:3210/mcp","headers":{"Authorization":"Bearer <mcpToken>"}}'
```

完成后可用 `cmd mcp list` / `cmd mcp get mistake-book` 检查，会话内用 `/mcp` 查看连接状态与工具数（应为 19 个）。

### 技能文件

把 `skills/mistake-book/SKILL.md` 复制到：

```text
~/.commandcode/skills/mistake-book/SKILL.md
```

（Command Code 也自动发现 `~/.agents/skills/`，两处可任选其一；同名冲突时 `.commandcode/` 优先。）

---

## 3. OpenCode（v2）

### 3.1 配置文件（`opencode.json` / `opencode.jsonc`）

OpenCode v2 将 MCP 服务器放在 `mcp.servers` 下：

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "servers": {
      "mistake-book": {
        "type": "remote",
        "url": "http://127.0.0.1:3210/mcp",
        "oauth": false,
        "headers": {
          "Authorization": "Bearer <mcpToken>"
        }
      }
    }
  }
}
```

- `type` 必须是 `"remote"`；`oauth: false` 用于纯 Bearer 头鉴权（否则 OpenCode 默认尝试 OAuth 发现）。
- 默认 `protocol: "auto"` 会先发 `server/discover` 探测 2026-07-28，本服务支持，连接会直接成功；若需强制旧握手可设 `"protocol": "legacy"`。
- 若 `url` 指向远端会话 / 容器内的本机服务，请按 OpenCode 文档设置 `pool` / 端口转发。

命令行等价添加（在项目目录执行，`--global` 可写到全局配置）：

```bash
opencode mcp add mistake-book --url http://127.0.0.1:3210/mcp \
  --header 'Authorization: Bearer <mcpToken>'
```

随后运行 `opencode mcp list` 应显示 `connected`。

### 技能文件

把 `skills/mistake-book/SKILL.md` 复制到：

```text
~/.agents/skills/mistake-book/SKILL.md
```

---

## 4. 排障

| 现象 | 排查 |
| --- | --- |
| 401 Unauthorized | `Authorization: Bearer <mcpToken>` 与 `data/config.json` 的 `mcpToken` 不一致（或环境变量 `MISTAKEBOOK_MCP_TOKEN` 覆盖了它）。 |
| 连接被拒绝 / `ECONNREFUSED` | MistakeBook 未启动，或端口被改动。先打开 `http://127.0.0.1:<port>/api/health`。 |
| 端口占用导致启动失败 | 修改 `data/config.json` 的 `port` 或设置 `MISTAKEBOOK_PORT`，并同步修改客户端 URL。 |
| OpenCode 探测失败 | 确认端点路径是 `/mcp`（不是 `/api`），且响应头/体未被代理改写；`curl` 或 `Invoke-WebRequest` 检查 `POST /mcp` 返回 401（说明服务在线，令牌缺失）而非 404。 |
| 工具调用返回 `delivered: 0` | `ui_*` 页面控制指令需要浏览器端打开 MistakeBook 页面（SSE 已连接）才能生效。 |
| 只看到部分工具 / 硬删工具不存在 | 这是预期：共 19 个工具，且不暴露任何物理硬删工具（只允许 `soft_delete_question`）。 |
| 403 Forbidden（Origin / Host） | MCP 服务只接受本机回环来源，防止 DNS rebinding；不要从远程网页或非回环 Host 访问。 |
