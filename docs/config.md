# 配置与环境变量规范

## 1. 数据目录定位（程序与数据分离）

| 运行形态 | 数据目录 `data/` 的定位方式 |
| --- | --- |
| 打包后的单文件 `MistakeBook.exe`（Node SEA） | `path.dirname(process.execPath) + '/data'` |
| 开发模式（`node server/src/...`） | 项目根目录 + `/data`（由 `server/src/paths.ts` 基于模块路径推算） |

**严禁使用 `process.cwd()`**。这样把移动硬盘插到任意电脑、从任意盘符或任意快捷方式双击启动，都能找到同一份 `data/`。

运行时目录结构：

```text
MistakeBook/
├── MistakeBook.exe           # 单文件可执行程序
├── skills/mistake-book/      # 首次启动若缺失则释放一份 SKILL.md
└── data/                     # 唯一需要备份的数据目录
    ├── mistakes.db           # 单文件 SQLite（DELETE 日志模式，无 -wal / -shm）
    ├── config.json           # 轻量配置
    └── backups/              # VACUUM INTO 热备份快照（*.db）
```

## 2. `data/config.json`

首次启动时若文件不存在会自动创建；`mcpToken` 为空或缺失时用 32 字节密码学随机数生成（base64url，43 个字符）并写回文件。

```json
{
  "port": 3210,
  "host": "127.0.0.1",
  "mcpToken": "（首次启动自动生成的 base64url 随机串）",
  "backupRetention": 20,
  "autoOpenBrowser": true
}
```

| 字段 | 类型 | 默认值 | 对应环境变量 | 说明 |
| --- | --- | --- | --- | --- |
| `port` | integer `1..65535` | `3210` | `MISTAKEBOOK_PORT` | HTTP / MCP / SSE 监听端口。启动时若被占用：打印明确的占用提示并退出（非 0 退出码），提示用户关闭占用进程或修改端口。 |
| `host` | string | `"127.0.0.1"` | `MISTAKEBOOK_HOST` | 监听地址。默认仅回环可访问；**改成 `0.0.0.0` 会把错题库与 MCP 暴露到局域网，请自行评估风险**。 |
| `mcpToken` | string（无空白字符） | 自动生成随机串 | `MISTAKEBOOK_MCP_TOKEN` | MCP 端点 `POST /mcp` 的 Bearer 凭证，校验 `Authorization: Bearer <mcpToken>`；校验失败返回 `401`（附 `WWW-Authenticate: Bearer`）。 |
| `backupRetention` | integer `>= 1` | `20` | `MISTAKEBOOK_BACKUP_RETENTION` | `data/backups/` 保留的备份快照数量上限；每次热备份后超出部分按时间最旧优先删除。 |
| `autoOpenBrowser` | boolean | `true` | `MISTAKEBOOK_AUTO_OPEN_BROWSER` | 启动 HTTP 服务后是否自动打开默认浏览器访问本地地址。调试 / 无头环境可设为 `false`。 |

### 终端 TUI 环境变量（仅环境变量，不写入 `config.json`）

| 环境变量 | 取值 | 默认 | 说明 |
| --- | --- | --- | --- |
| `MISTAKEBOOK_TUI` | `auto` / `1,true,on,yes` / `0,false,off,no,plain` | `auto` | 后端终端现代 TUI 控制台开关。`auto` 仅在 stdout 与 stdin 均为 TTY（且 `TERM !== dumb`）时启用；非 TTY / 管道 / 自检脚本自动回退纯日志。`npm run dev` 并行模式默认注入 `MISTAKEBOOK_TUI=0`；`npm run dev:server` 与双击 `MistakeBook.exe` 默认启用。 |
| `NO_COLOR` | 非空 | 未设置 | 禁用 TUI 的 ANSI 颜色（保留框线与布局）。 |
| `TERM` | 字符串 | — | `dumb` 时自动回退纯日志 / 禁用颜色。 |

TUI 快捷键：`O` 打开网页端、`M` 打开「MCP 管理」页、`R` 立即刷新指标、`Q` 或 `Ctrl+C` 安全关闭数据库连接并退出。面板实时显示：网页端 / MCP 端点 / MCP 管理 / 数据目录 / 技能文件 / 配置文件 / MCP 协议与隐藏令牌、错题与回收站数量、AI 待处理求助、SSE 连接数、备份数、数据库体积与资源数，以及最近事件流（AI 求助、页面控制指令、细类确认、数据变更）。

### 优先级与校验

1. **优先级**：环境变量 > `data/config.json` > 内置默认值。
2. **环境变量布尔值**：`1 / true / yes / on` 视为 `true`，`0 / false / no / off` 视为 `false`（大小写不敏感）。
3. **校验失败**：配置值类型或范围非法时启动立即失败，错误信息包含字段名与收到的值，不静默回退。
4. **自动补全**：`config.json` 存在但缺少字段时按默认值补全（仅在需要写回自动生成的 `mcpToken` 时落盘；写文件采用「临时文件 + 原子重命名」）。
5. **不通过 API 暴露**：`config.json` 与 `app_meta` 表均不通过任何 HTTP / MCP 接口暴露；`/mcp` 不返回 `mcpToken`。

### 开发模式 `.env`

开发模式启动时若项目根目录存在 `.env`，可由入口自动载入（不覆盖已存在的进程环境变量）。参考 `.env.example`；`.env` 已被 `.gitignore` 忽略。

```dotenv
MISTAKEBOOK_PORT=3210
MISTAKEBOOK_HOST=127.0.0.1
MISTAKEBOOK_MCP_TOKEN=change-me-to-a-long-random-token
MISTAKEBOOK_BACKUP_RETENTION=20
MISTAKEBOOK_AUTO_OPEN_BROWSER=true
```

### 首次启动行为（摘要）

1. 定位并创建 `data/`、`data/backups/`。
2. 读取 / 初始化 `data/config.json`，合并环境变量。
3. 以 `PRAGMA journal_mode = DELETE; PRAGMA foreign_keys = ON;` 打开 `data/mistakes.db`。
4. 执行基线 schema（幂等）并运行种子脚本（写入 105 个锁定大类与初始细类）。
5. 启动 HTTP 服务；端口被占用时给出提示并退出。
6. 按 `autoOpenBrowser` 打开浏览器；退出时先关闭 SSE 连接并安全 `db.close()` 数据库连接。
