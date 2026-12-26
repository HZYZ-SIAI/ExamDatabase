# MistakeBook — 个人高考全科错题数据库系统

可放入移动硬盘即插即用的个人高考全科错题数据库，最终打包为免预装 Node.js 的单文件
Windows 可执行程序（`MistakeBook.exe`），并通过 MCP（Streamable HTTP）与 `SKILL.md`
接入 VS Code / Command Code / OpenCode 等外部 AI 工具。

> 当前进度：**阶段 1–5 全部完成**。
> - 阶段 1：项目骨架、`package.json`、配置规范、`schema.sql`、105 大类 + 初始细类种子脚本。
> - 阶段 2：后端核心（`node:sqlite` 兼容封装与 `DELETE` 模式、assets BLOB 上传/去重/读取/GC、`VACUUM INTO` 热备份与安全恢复、REST API、SSE 实时控制通道、MCP Streamable HTTP 双时代协议与 19 个工具、`SKILL.md`、三端客户端配置）。
> - 阶段 3：Vue 3 + Vite + TypeScript 前端（基于 `riz-ui` + 自建补充组件）、KaTeX + mhchem + DOMPurify 渲染管线、搜索筛选/录入编辑/浏览模式/知识点管理/回收站/数据管理页、SSE 连接与提醒徽标、WebP 图片压缩上传。
> - 阶段 4：做题模式（perfect-freehand 题干叠加批注层 + 多页草稿纸 + 矢量 JSON 实时入库/恢复 + 批注合成图与草稿 PNG 打包 + 三按钮渐进求助/SSE 状态回显/补充留言/取消/批改确认卡）+ 组卷与导出（组卷篮拖拽排序、A4 打印样式 PDF、Markdown ZIP / 单文件 Base64）。
> - 阶段 5：`sea-config.json` + `scripts/build-server.mjs` / `scripts/build-exe.mjs`（esbuild 后端单文件 + Node SEA blob + postject 注入单文件 `MistakeBook.exe`）+ `scripts/self-check.mjs`（本地目录模拟移动硬盘 17 项自动化自检，全部通过）。
> - 功能完善：现代终端 TUI 控制台（`server/src/tui.ts`，实时指标 + 事件流 + 快捷键 O/M/R/Q，非 TTY 自动回退纯日志）+ 独立「MCP 管理」页（`/mcp-manage`，MCP 配置全部迁出数据管理页）+ 快速配置提示词 Setup Prompt（通用 / VS Code / Command Code / OpenCode，交给 AI 自动写 MCP 配置、安装并阅读 SKILL.md、验证连接）+ `GET /api/skill` 技能在线原文。
> - 功能完善（MD 模板导入）：错题界面新增「从 MD 模板导入」对话框；专用 Skill 由 `GET /api/md-import/skill` 按当前数据库动态生成（固定科目-题型、错因、全部锁定大类与当前细类、模板与 create 规则），可在对话框复制/下载/预览；粘贴 AI 生成的错题 Markdown 解析后自动填入表单；遇到 `create：细类名称` 时逐项提示「创建该细类并选中」或「留空，手动选择」。

## 技术栈与硬性约束

- 前端：Vue 3（`<script setup>`）+ Vite + TypeScript；`Yun-Hydrogen/riz-ui`；KaTeX + `mhchem` + 内联 SVG + DOMPurify；`perfect-freehand` + Pointer Events 手写批注。
- 后端：Node.js（锁定 **24.15.0**，最低 `>=24.0.0`）+ `node:sqlite`（无任何原生 `.node` 模块）；HTTP + SSE 实时通道；纯 JS ZIP（`fflate`）。
- 打包：Node SEA + SEA assets（内嵌后端 bundle、前端 `dist/`、`db/schema.sql`、`SKILL.md`）。本机锁定 Node **v24.15.0**，使用 `node --experimental-sea-config sea-config.json` 生成 blob + `postject` 注入 `NODE_SEA_BLOB`；Node 26.9+ 可直接使用 `node --build-sea sea-config.json`（同一份配置约定）。
- 数据定位：`path.dirname(process.execPath)`（开发模式为项目根目录），禁用 `process.cwd()`。
- SQLite：`PRAGMA journal_mode = DELETE`、`PRAGMA foreign_keys = ON`；二进制只存 `assets.data` BLOB；列表 / 筛选 / FTS 接口不读取 `data` 列。

## 已核对的 riz-ui 能力（GitHub 提交 `2366d4f2df9650b7ba9973d878dc89b68b0e43ba`）

- 组件（18 个）：`rizui_card`、`rizui_cfgrow`、`rizui_infobox`、`rizui_dialog`、`rizui_toast`、`rizui_code`、`rizui_nav`（别名 `rizui_sidebar`）、`rizui_button`、`rizui_progress`、`rizui_circle_progress`（别名 `rizui_progress_circle`）、`rizui_switch`、`rizui_checkbox`、`rizui_slider`、`rizui_timeline`、`rizui_dropdown`、`rizui_colorpicker`、`rizui_text`、`rizui_mdeditor`。
- 工具函数：`openURL(url, target?)`。
- 未覆盖的表格、标签页、多选筛选、画布、打印视图等由项目自建原生组件补充，不臆造不存在的 RizUI 组件或 Props。
- 依赖通过 GitHub 源码 tarball 固定到上述提交（npm 12 对 `github:` git 依赖的 `allowScripts` 准备流程存在兼容问题，改用 tarball 安装可稳定复现）。

## 完整项目目录树

```text
ExamDataBase/
├── package.json                      # 脚本与 allowScripts（阶段 2/4/5 增量更新）
├── tsconfig.base.json                # 阶段 1
├── .gitignore / .env.example         # 阶段 1
├── sea-config.json                   # 阶段 5：SEA 配置（build-exe.mjs 按最新 web/dist 自动生成/更新）
├── README.md
├── docs/
│   ├── config.md                     # 环境变量与 config.json 规范
│   ├── config.example.json
│   ├── api.md                        # 阶段 2：REST API / SSE / 求助队列数据结构
│   └── mcp-clients.md                # 阶段 2：VS Code / Command Code / OpenCode 即抄即用配置
├── shared/
│   ├── constants.ts                  # 科目 / 题型 / 错因 / 资源类型 / UI 页面等共享枚举
│   ├── md-import.ts                  # MD 模板解析器：章节/```svg/枚举/知识点匹配/create 请求/表单载荷（前后端与测试共用）
│   └── version.ts                    # 应用名 / 版本 / MCP 协议版本常量
├── server/
│   ├── tsconfig.json
│   ├── src/
│   │   ├── index.ts                  # 后端入口：配置、迁移、监听、打开浏览器、端口占用提示、TUI 启动、优雅退出
│   │   ├── tui.ts                    # 现代终端 TUI：ANSI 备用屏幕、CJK 宽度对齐、实时指标/事件流、O/M/R/Q 快捷键
│   │   ├── app.ts                    # HTTP 服务组装：Host 防护、静态前端、/api、/mcp、SSE
│   │   ├── paths.ts                  # data/ 与 skills/ 定位（execPath / 项目根，禁用 cwd）
│   │   ├── config.ts                 # config.json + 环境变量合并、随机 mcpToken、校验
│   │   ├── errors.ts                 # AppError 与 HTTP 错误辅助
│   │   ├── runtime.ts                # 进程内共享运行时（DbHandle / EventBus / AiRequestCenter）
│   │   ├── skills.ts                 # SEA 启动时释放 SKILL.md + loadSkillContent()（/api/skill 原文）
│   │   ├── md-import-skill.ts        # 动态生成「从 MD 模板导入」专用 Skill（固定枚举 + 105 大类/当前细类 + 模板/示例）
│   │   ├── db/
│   │   │   ├── schema.sql            # 表结构 / 大类锁定触发器 / FTS5 同步触发器 / attempt_logs 不可覆写
│   │   │   ├── seed-data.ts          # 105 大类 + 346 初始细类
│   │   │   ├── seed.ts               # 幂等种子脚本 + CLI
│   │   │   ├── sqlite.ts             # DatabaseSync / Database 版本兼容、PRAGMA、事务、DbHandle
│   │   │   └── migrate.ts            # 基线 schema + 增量列升级 + 种子 + SEA 资源读取
│   │   ├── util/
│   │   │   └── validate.ts           # 输入校验 / JSON / 日期边界 / LIKE 转义等
│   │   ├── realtime/
│   │   │   └── event-bus.ts          # SSE 客户端管理、心跳、广播、本地观察者 observe()、优雅关闭
│   │   ├── services/
│   │   │   ├── assets.ts             # BLOB 上传/去重/读取/孤立资源 GC/VACUUM
│   │   │   ├── questions.ts          # 错题 CRUD / 软删除 / 回收站 / FTS5 + 组合筛选
│   │   │   ├── knowledge-tags.ts     # 细类受控新增 / 审批 / 重命名 / 合并去重 / 删除保护
│   │   │   ├── ai-requests.ts        # 求助队列、长轮询认领、回复回写、attempt_logs 落库与规则兜底
│   │   │   ├── backups.ts            # VACUUM INTO 热备份、保留策略、校验、安全恢复与回滚
│   │   │   └── stats.ts              # 按科目 / 错因 / 掌握度 / 大类 / 细类统计
│   │   ├── routes/
│   │   │   └── api.ts                # REST API（/api/events、/api/assets、/api/backups、/api/mcp/clients、/api/skill、/api/md-import/skill…）
│   │   └── mcp/
│   │       ├── server.ts             # Streamable HTTP：2026-07-28 无状态 + 2025-11-25 legacy
│   │       ├── tools.ts              # 19 个 MCP 工具（Schema + Handler）
│   │       └── client-configs.ts     # 三端配置 + Setup Prompt（generic/vscode/commandcode/opencode）
│   └── tests/
│       ├── database.test.ts          # schema / 触发器 / FTS / 种子（9 项）
│       ├── config.test.ts            # config.json / 环境变量 / 校验（3 项）
│       ├── services.test.ts          # 服务层（questions / tags / ai-requests / stats / backups 等 8 项）
│       ├── http-mcp.test.ts          # REST / SSE / MCP 双协议 / Setup Prompt / /api/skill / MD 导入 Skill 端到端（7 项）
│       ├── tui.test.ts               # TUI 宽度/帧对齐/TTY 检测/EventBus.observe/模拟终端按键与恢复（5 项）
│       ├── md-import.test.ts         # MD 导入解析器（模板/SVG/create/枚举校验）与动态 Skill 生成（4 项）
│       └── helpers.ts
├── skills/
│   └── mistake-book/
│       └── SKILL.md                  # 阶段 2：知识点铁律 / 三按钮策略 / 安全边界 / 工具速查
├── scripts/
│   ├── dev.mjs                       # 并行启动后端 + Vite（并行模式默认注入 MISTAKEBOOK_TUI=0）
│   ├── build-server.mjs              # 阶段 5：esbuild 打包后端单文件 build/server.cjs
│   ├── build-exe.mjs                 # 阶段 5：Vite → esbuild → sea-config.json → SEA blob → postject → MistakeBook.exe
│   └── self-check.mjs                # 阶段 5：本地目录模拟移动硬盘运行自检（17 项）
├── build/                            # 阶段 5 构建产物（已 gitignore）
│   ├── server.cjs                    # esbuild 后端 CJS bundle（约 275 KB）
│   ├── sea-prep.blob                 # node --experimental-sea-config 生成的 SEA blob（约 2.9 MB）
│   ├── MistakeBook.exe               # 单文件可执行程序（约 90.4 MB，内嵌 80 项资源）
│   ├── build-info.json               # 构建元数据（Node 版本、体积、资源数）
│   └── portable-test/                # self-check 模拟移动硬盘目录（DriveB/MistakeBook/…）
├── web/                              # 阶段 3：Vue 3 前端（构建产物 web/dist 由后端托管）
│   ├── index.html
│   ├── vite.config.ts                # 开发代理 /api → 127.0.0.1:3210；别名 @ 与 @shared
│   ├── tsconfig.json                 # vue-tsc 类型检查（Bundler resolution）
│   └── src/
│       ├── main.ts / App.vue / router.ts / env.d.ts
│       ├── api/
│       │   ├── types.ts              # 与后端一致的类型定义
│       │   └── client.ts             # REST 客户端、ApiError、assetUrl / 搜索参数构建
│       ├── stores/
│       │   ├── events.ts             # SSE 连接、ui_* 指令、AI 求助/细类确认徽标与弹窗状态
│       │   ├── search.ts             # 搜索筛选表单 ↔ API 参数、ui_apply_filters 回填
│       │   ├── knowledge.ts          # 知识点体系共享缓存（tags:updated 自动刷新）
│       │   ├── ui.ts                 # 做题队列 / 组卷篮共享输入（阶段 4 对接）
│       │   └── toasts.ts             # 全局 toast 队列（由 rizui_toast 呈现）
│       ├── components/
│       │   ├── MathMarkdown.vue      # marked + 占位符抽取公式 → KaTeX/mhchem → DOMPurify
│       │   ├── SafeSvg.vue           # DOMPurify SVG profile 净化（禁 script/foreignObject）
│       │   ├── ImageGallery.vue / QuestionContent.vue
│       │   ├── KnowledgeFilterPanel.vue / KnowledgeSelector.vue   # 大类/细类多选 / 细类挂载
│       │   ├── ImageUploader.vue     # Canvas 压缩 WebP（长边 ≤1600）→ POST /api/assets
│       │   ├── DrawingCanvas.vue     # 阶段 4：Pointer Events + perfect-freehand 压感画布（归一化矢量点）
│       │   ├── PracticeToolbar.vue   # 阶段 4：钢笔/荧光/橡皮/颜色/粗细/撤销重做/清空/仅触控笔
│       │   ├── ComposePrintDocument.vue  # 阶段 4：A4 卷面预览 / 打印文档
│       │   ├── MdImportDialog.vue    # 从 MD 模板导入对话框：Skill 复制/下载/预览、解析预览、create 细类二选一
│       │   ├── QuestionCard.vue / TopBar.vue / PendingApprovalDialog.vue / ToastHost.vue
│       │   └── …
│       ├── views/
│       │   ├── SearchView.vue        # 搜索/筛选/管理（分页、删除确认、更好解法快捷筛选、组卷篮勾选、从 MD 导入错题入口）
│       │   ├── QuestionEditView.vue  # 录入/编辑 + 实时预览 + 图片上传 + 知识点挂载 + 从 MD 模板导入
│       │   ├── QuestionBrowseView.vue# 浏览模式：默认折叠关键思路/标准答案；attempt_logs 留档
│       │   ├── TagsView.vue          # 大类锁定只读；细类新增/重命名/合并/删除；待确认申请
│       │   ├── RecycleBinView.vue    # 恢复 / 彻底删除 / 清空回收站（触发 GC）
│       │   ├── DataView.vue          # 热备份/下载/恢复、GC/VACUUM、服务信息与优雅退出（MCP 配置已迁出）
│       │   ├── McpView.vue           # MCP 管理：Setup Prompt 目标切换+复制、连接信息、三端配置、SKILL 路径
│       │   ├── PracticeView.vue      # 阶段 4：做题模式（批注层 / 多页草稿纸 / 三按钮求助 / 确认卡）
│       │   └── ComposeView.vue       # 阶段 4：组卷篮 / 卷面设置 / 打印 PDF / Markdown 导出
│       ├── utils/
│       │   ├── markdown.ts           # 公式抽取 / KaTeX / DOMPurify / 缓存
│       │   ├── drawing.ts            # 归一化矢量笔迹解析/序列化、perfect-freehand 描边、PNG 合成
│       │   ├── encoding.ts           # Base64 / DataURL 工具
│       │   ├── export-markdown.ts    # Markdown ZIP（fflate）/ 单文件 Base64 导出
│       │   ├── image.ts              # Canvas WebP 压缩
│       │   └── format.ts             # 日期 / 字节 / 掌握度 / 标签文案
│       └── styles/main.css           # 全局样式 + A4 @media print 打印样式（复用 --rz-* 语义变量）
└── data/                             # 运行时自动生成（已 gitignore）
    ├── mistakes.db
    ├── config.json
    └── backups/
```

## 快速开始（阶段 1–5）

```powershell
npm install
npm test             # node --test：36 项后端测试（数据库 9 / 配置 3 / 服务层 8 / HTTP+MCP 7 / TUI 5 / MD 导入 4）
npm run typecheck    # tsc --noEmit（server + shared + tests） && vue-tsc -p web/tsconfig.json --noEmit

npm run build:web    # Vite 构建 web/dist（由后端静态托管）
npm run dev          # 同时启动后端（:3210）与 Vite（:5173，代理 /api）；并行模式默认关闭后端 TUI
# 或者只启动后端（TTY 下默认启用现代 TUI 控制台；非 TTY 自动回退纯日志）
npm run dev:server   # TUI 快捷键：O 打开网页 / M 打开 MCP 管理 / R 刷新 / Q 或 Ctrl+C 安全退出
                     # MISTAKEBOOK_TUI=0 回退纯日志；MISTAKEBOOK_AUTO_OPEN_BROWSER=false 关闭自动开浏览器

npm run build:exe    # 阶段 5：构建单文件 build/MistakeBook.exe（含 Vite 重建；可用 -- --skip-web 复用 dist）
npm run self-check   # 阶段 5：本地目录模拟移动硬盘自检（默认 build/portable-test；可 -- --dir <目录>）
```

- 开发模式 Vite 通过 `MISTAKEBOOK_DEV_PROXY`（默认 `http://127.0.0.1:3210`）代理 `/api`（含 SSE）；生产模式由后端直接托管 `web/dist`（SPA 回退到 `index.html`，静态资源长缓存，HTML no-cache）。
- 启动后：健康检查 `GET http://127.0.0.1:3210/api/health`；MCP 端点 `POST /mcp`；三端即抄即用 MCP 配置与 Setup Prompt：打开左侧 **「MCP 管理」** 页（`/mcp-manage`）或 `GET /api/mcp/clients`，说明见 [docs/mcp-clients.md](docs/mcp-clients.md)；优雅退出：`POST /api/shutdown`、TUI 按 `Q` 或「数据管理」页按钮。
- 技能文件：`skills/mistake-book/SKILL.md`（在线原文 `GET /api/skill`）；复制到 `~/.agents/skills/mistake-book/SKILL.md`（VS Code / OpenCode）或 `~/.commandcode/skills/mistake-book/SKILL.md`（Command Code），或直接把「MCP 管理」页的 Setup Prompt 发给 AI 让它自动完成。

配置规范见 [docs/config.md](docs/config.md)（含 `MISTAKEBOOK_TUI` / TUI 快捷键）；REST / SSE / 求助数据结构见 [docs/api.md](docs/api.md)。

## 功能完善：现代终端 TUI、MCP 管理 / Setup Prompt 与 MD 模板导入

### 1. 后端终端现代 TUI（`server/src/tui.ts`）

- **启用条件**：默认 `MISTAKEBOOK_TUI=auto`，仅当 stdout 与 stdin 均为 TTY（且 `TERM !== dumb`）时启用；`MISTAKEBOOK_TUI=1` 在 stdout TTY 时强制启用，`MISTAKEBOOK_TUI=0/false/off/no/plain` 回退原纯日志。管道 / 重定向 / 自检脚本等非 TTY 环境自动回退纯日志，不影响 `self-check` 与自动化测试。`npm run dev` 并行模式默认注入 `MISTAKEBOOK_TUI=0`（避免 Vite 输出干扰 TUI）；`npm run dev:server` 与双击 `MistakeBook.exe` 默认进入 TUI。
- **界面**：ANSI 备用屏幕（alternate screen）+ 隐藏/恢复光标，退出或异常时自动还原终端；自绘等宽框线（`╭─╮│╰╯`）与按显示宽度计算的分隔线（中文全角按 2 列、忽略 ANSI 转义，窄屏自动切 2 列指标卡与紧凑快捷键）。`NO_COLOR` 可关闭 ANSI 颜色但保留布局。
- **实时信息**：连接信息（网页端、MCP 管理页、MCP 端点、MCP 协议、数据目录、技能文件、配置文件、隐藏的访问令牌提示）、实时指标（错题/回收站、AI 待处理求助、SSE 连接/备份份数、数据库体积/资源数；1 秒刷新）、最近事件流（通过 `EventBus.observe()` 接收 AI 求助创建/认领/回复/取消、`ui_*` 页面控制指令、细类确认、数据变更等，节流重绘，最多 8 行自动换行）、运行时长与运行模式（SEA 单文件 / 开发模式）。
- **快捷键**（原始键盘输入，仅 TTY）：`O` 打开网页端；`M` 打开「MCP 管理」页（`/mcp-manage`）；`R` 立即刷新；`Q` 或 `Ctrl+C` 安全关闭数据库连接并退出（退出后恢复终端并打印「已安全退出」）。
- **验证**：`server/tests/tui.test.ts` 5 项单测（宽度/ANSI、宽窄屏帧对齐与信息完整、`shouldUseTui` TTY/开关判断、`EventBus.observe`、模拟终端渲染 + O/M/R/Q 快捷键 + stop 恢复终端），全部通过；入口改动后 `node --test` 36/36 通过。

### 2. 独立「MCP 管理」页与 Setup Prompt（AI 自动配置）

- **位置迁移**：新增侧边导航「MCP 管理」（路由 `/mcp-manage`，`web/src/views/McpView.vue`），集中展示 MCP 连接信息、三端客户端配置（含 VS Code 旧版托管 `.vscode/mcp.json` 与 Command Code CLI）、SKILL.md 放置路径与说明；`DataView.vue` 中所有 MCP 配置已移除，仅保留备份 / 维护 / 服务信息 / 退出，并提供「前往 MCP 管理」按钮。SSE `ui_navigate` 页面枚举新增 `mcp`（共享 `UI_PAGES` / MCP 工具 Schema / `SKILL.md` 同步更新）。
- **一键 Setup Prompt**：`GET /api/mcp/clients` 在原有 `endpoint / token / 三端配置 / skill_paths / notes` 基础上新增 `web_url`、`mcp_manage_url`、`skill_url`、`skill_source_path` 与 `setup_prompts`（`generic` / `vscode` / `commandcode` / `opencode` 四份中文提示词，内嵌真实端口、`mcpToken`、`/api/skill` 技能在线地址、本机 SKILL.md 路径与目标客户端配置 JSON）。提示词要求 AI：读取并安装 SKILL.md → 写入/合并对应客户端 MCP 配置（或执行 CLI）→ 重新加载连接，调用 `server/discover`（或 legacy `initialize`）、`tools/list`（19 个工具）、`get_stats` / `list_knowledge_tags` 等只读调用验证 → 排障 401/连接被拒并遵守安全边界 → 汇报配置文件路径与结果。
- **页面交互**：`McpView.vue` 顶部「快速配置提示词（Setup Prompt）」卡片提供「通用 AI / VS Code / Command Code / OpenCode」目标切换 + 目标说明 + `rizui_code`（自带右上角悬浮复制按钮）代码块；下方为 MCP 连接信息（端点、协议版本、网页端、管理页、Token、技能在线地址、技能本地路径）与三端即抄即用配置。
- **技能在线原文**：`server/src/skills.ts` 新增 `loadSkillContent()`（优先读取已释放磁盘文件，回退 SEA 资源/开发源码），新增 `GET /api/skill`（`text/markdown; charset=utf-8`, `no-store`）供 Setup Prompt 与 AI 直接抓取全文。
- **文档/技能同步**：`SKILL.md` 更新 MCP 管理页、`/api/mcp/clients` 的 Setup Prompt 与 `/api/skill` 指引，`ui_navigate` 页面加入 `mcp`；`docs/mcp-clients.md` 新增「一键 Setup Prompt」章节；`docs/config.md` 与 `.env.example` 增补 `MISTAKEBOOK_TUI` / `NO_COLOR` / `TERM` 说明。
- **测试与自检**：`http-mcp.test.ts` 增加对 `setup_prompts` 四份内容（端点/token/技能地址/客户端配置）、`/api/skill`、`/api/md-import/skill`、`ui_navigate` 的 `mcp` 枚举断言；`self-check.mjs` 增加 `/mcp-manage` SPA 回退、`/api/skill` 原文、`/api/md-import/skill`、`setup_prompts` 与 `mcp_manage_url` 校验（仍为 17 步，全部通过）。`npm run typecheck` 0 错误；`npm test` 36/36 通过。

### 3. 从 Markdown 模板导入错题（MD Import · 网页版 AI 无 MCP 兜底）

- **入口**：
  - 「搜索与管理」页顶部新增 **「从 MD 导入错题」** 按钮 → 跳转 `/questions/new?mdImport=1`，进入录入页后自动打开导入对话框并清理 query；
  - 「录入错题 / 编辑错题」页顶部新增 **「从 MD 模板导入」** 按钮；对话框关闭后可随时重新打开，解析结果一键填入当前表单（不自动保存，只填入文本字段与知识点；图片保留/需手动上传；`掌握度` 仅在 MD 提供可选 `掌握度` 时覆盖，否则保持表单现有值）。
- **专用 Skill（仅此对话框使用，可复制 / 下载 / 预览）**：
  - 后端 `server/src/md-import-skill.ts` 的 `buildMdImportSkill(db)` 动态生成，接口 `GET /api/md-import/skill` 返回 `{ filename: 'mistakebook-md-import-skill.md', content }`；
  - 内容强制写入不可自定义的固定枚举：6 科 ↔ 允许题型映射表（按 `QUESTION_TYPES`）、5 个错因枚举（`ERROR_TYPES`）、`掌握度` 不需要由 AI 输出；
  - 写入当前数据库完整知识点体系：105 个锁定大类（含册别）与当前全部细类（含用户自定义细类，当前约 346+ 个；以 `**大类**（册别）：细类1；细类2；…` 列出）；
  - 写入 `科目 > 大类 > 细类` 引用规则、同义细类禁令、大类锁定、`create：细类名称` 唯一合法新增写法、固定五章节输出模板、公式（`$...$` / `$$...$$` / `$\ce{...}$` / `\pu{...}`）与内联 SVG 规范、输出前自检清单、完整数学示例；
  - 对话框顶部提供「复制 Skill」「下载 Skill (.md)」「查看 Skill 全文」按钮（`rizui_code` 也自带右上角复制），获取失败可重试。
- **Markdown 模板与解析器（`shared/md-import.ts`）**：
  - 固定章节：`## 基本信息`（`- 科目：`、`- 题型：`、`- 错因：`、`- 来源：`、`- 错因备注：`）、`## 题干`、`## 关键思路`、`## 标准答案`、`## 知识点`；
  - 章节内 ```` ```svg ```` 代码块会被自动抽取到独立的「题干 SVG / 关键思路 SVG / 标准答案 SVG」字段并从 Markdown 移除（也兼容 `## 题干 SVG` 等独立章节）；`###` 小标题与其他语言代码块（如 `python`）保留在对应 Markdown 中；
  - 兼容外层 ```` ```markdown ```` 包裹、YAML frontmatter（`subject` / `question_type` / `error_type` / `source` / `error_note` / `tags`）、字段名加粗与中英文冒号；
  - 知识点行兼容 `>` / `｜` / `|` / `→` / `/` 分隔；大类后缀空格差异可容错匹配；细类名称内部的 `/`（如 `一元二次不等式恒成立/有解`、`实词/通假/古今异义`）完整保留；同科其他大类下的同名细类会自动归位并提示；跨科知识点行会被忽略并提示；
  - 必填校验：科目必须属于 6 科固定枚举；题型必须与科目匹配（不匹配给出该科允许题型）；题干 Markdown 或 SVG 至少一项；非法错因会提示并留空；缺 「## 题干」/内容为空列入阻断错误（`errors`），存在阻断错误时预览高亮且「填入表单」禁用。
- **`create：` 新细类确认流程**：
  - MD 写法：`- 科目 > 大类 > create：细类名称`（解析器也兼容 `create: xxx` 与 `create：xxx（细类名称）` 等括号注释，自动规范化出名；已有同名细类则直接匹配并提示无需 create；名称超过 80 字会提示忽略）；
  - 若细类不存在但 AI 未写 `create：`，也生成 `explicit_create: false` 的待确认请求（默认选「留空，手动选择」；显式 `create：` 默认选「创建该细类并选中」）；
  - 解析结果下方逐项列出请求并展示「科目 / 大类 → 细类名称 / 原行」，提供两个可点击选项：**「创建该细类并选中」** 与 **「留空，手动选择」**；主按钮文案实时显示「填入表单并创建 N 个细类」或「填入表单」；
  - 仅选中「创建」项在点击填入时调用现有受控接口 `POST /api/knowledge-tags/minors`（`approved_by_user: true`，由用户在对话框中明确确认），成功后刷新知识点缓存并把新 `minor_id` 与已匹配细类一起挂载；选「留空」则不创建、不挂载，导入后可在表单知识点选择器手动选择；任一创建失败会提示并保留对话框（已成功的细类仍会刷新缓存）。
- **预览与填入**：对话框展示科目/题型/错因/来源/错因备注、已匹配知识点、题干 KaTeX+SVG 预览、各 SVG/关键思路/标准答案填写状态、错误与提示列表；「填入表单」后写回录入/编辑页的 `subject / question_type / content_md / content_svg / key_idea_md / key_idea_svg / standard_answer_md / standard_answer_svg / error_type / error_note / source / minor_ids`（可选 `mastery_score`），由用户核对并点击保存。
- **文档/测试/自检**：`docs/api.md` 增加 `/api/md-import/skill`；主 `SKILL.md` 安装说明补充 MD 导入入口；`server/tests/md-import.test.ts` 4 项单测（标准解析/SVG 提取/斜杠细类/create 去重、外层围栏/frontmatter/非法错因/跨科忽略、枚举与章节校验/超长名称、Skill 完整枚举与全部 105 大类/当前细类/模板规则）；`npm test` 36/36 通过、`npm run typecheck` 0 错误；`self-check` 验证单文件版 `/api/md-import/skill` 可用。

## 阶段 5 单文件打包与移动硬盘自检

### 构建链路（本机 Node v24.15.0 + Windows）

- `npm run build:exe`（`scripts/build-exe.mjs`）一次完成：
  1. **前端**：调用 `vite build --config web/vite.config.ts` 生成最新 `web/dist`（传 `-- --skip-web` 可复用现有产物）；
  2. **后端单文件**：`scripts/build-server.mjs` 用 esbuild 将 `server/src/index.ts`（含 `shared/`、`tui.ts`、`md-import-skill.ts`）打包为 CommonJS `build/server.cjs`（约 275.6 KB，0 warnings；`node:*` 内置模块保持 external）。源码适配：`paths.ts` 改为惰性读取 `import.meta.url`（CJS bundle / SEA 下返回 `null`，始终走 `isSea()` + `path.dirname(process.execPath)` 分支）；`migrate.ts` 在 SEA 下优先从资源 `db/schema.sql` 读取基线 schema；`seed.ts` 的 CLI 判定在 CJS 下安全失效。
  3. **生成 `sea-config.json`**：递归扫描 `web/dist/**`，按 `web/<相对路径>` 写入 `assets`（当前 78 个前端文件 + `db/schema.sql` + `skills/mistake-book/SKILL.md`，共 80 项），前端哈希名每次重建自动更新；
  4. **SEA blob**：`node --experimental-sea-config sea-config.json` → `build/sea-prep.blob`（约 2.9 MB）；
  5. **注入 exe**：复制当前 `node.exe` 为 `build/MistakeBook.exe`，用 `postject`（devDependency）注入 `NODE_SEA_BLOB`，sentinel fuse 为 `NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2`；产物约 90.4 MB，并写入 `build/build-info.json`。
- **关于 Node 版本**：Node 24.15 没有 `--build-sea`，采用官方等价流程 `node --experimental-sea-config` + `postject`；Node 26.9+ 可直接用 `node --build-sea sea-config.json`（同一份配置格式）。`postject` 输出的 `warning: The signature seems corrupted!` 属预期（修改了复制来的微软签名 `node.exe`），不影响本机运行；分发到其他电脑若遇 SmartScreen，可选择「仍要运行」或自行在注入后按 Node SEA 官方流程签名（`signtool`）。
- **SEA 资源读取**：`app.ts` 在 `isSea()` 时按 `web/<path>` 读取静态资源（SPA 回退 `web/index.html`）；`migrate.ts` 读 `db/schema.sql`；`skills.ts` 从 `skills/mistake-book/SKILL.md` 释放到 `<exe目录>/skills/mistake-book/SKILL.md`；`data/` 始终位于 `path.dirname(process.execPath)`，不使用 `process.cwd()`。

### 自动化自检（`npm run self-check`，17/17 通过）

脚本 `scripts/self-check.mjs`。默认在本地目录 `build/portable-test` 模拟移动硬盘（支持 `-- --dir <目录>` 自选根目录、`-- --exe <exe>` 指定可执行文件；`build/` 已被 gitignore）。本次实测目录：

`C:\Users\YunHydrogen\Documents\project-code\ExamDataBase\build\portable-test`（首次 `DriveA/MistakeBook/`，搬迁后重命名为 `DriveB/MistakeBook/`）。

自检将 **唯一文件 `MistakeBook.exe`** 复制到全新目录（无 `node_modules`、无 `web/dist`、无 Node.js），从无关空工作目录 `outside-cwd` 启动，用环境变量注入随机空闲端口并关闭自动打开浏览器，通过的子项：

1. 独立启动成功（`/api/health` 返回 `{ ok: true, name: 'MistakeBook' }`），cwd 与数据目录完全分离；
2. `/api/info` 的 `data_dir` / `db_path` / `backups_dir` 均精确落在 `MistakeBook.exe` 同目录的 `data/` 下；响应不含 `mcpToken`；
3. 首次启动自动创建 `data/config.json`（默认 `port=3210` / `host=127.0.0.1` / `backupRetention=20` / `autoOpenBrowser=true` + 自动生成 43 位 `mcpToken`）、`data/mistakes.db`、`data/backups/`；
4. 从 SEA 资源自动释放 `skills/mistake-book/SKILL.md`，内容与仓库源文件逐字节一致；
5. 无关 cwd（`outside-cwd`）保持为空，证明无 `process.cwd()` 依赖；
6. SEA 内嵌前端可访问：`/` 返回 index.html（含 `<title>MistakeBook…`、`id="app"`）、入口 JS/CSS 200、CSS 内引用的 KaTeX `.woff2` 字体 200、SPA 路由回退 `/practice` 与 MCP 管理页 `/mcp-manage` 200，`GET /api/skill` 返回技能原文（`text/markdown`），`GET /api/md-import/skill` 返回动态 MD 导入 Skill（含固定枚举、105 大类/当前细类引用与 `create：` 规则）；
7. REST `POST /api/questions` 写入自检题成功（201），数据进入 exe 旁的 SQLite；
8. `POST /api/backups` 一键热备份（`VACUUM INTO`）成功，`data/backups/mistakes-*.db` 生成且体积与响应一致；
9. MCP Streamable HTTP（2026-07-28 无状态协议 + Bearer 鉴权 + `MCP-Protocol-Version / Mcp-Method / Mcp-Name` 校验）调用 `tools/call search_questions` 成功并返回刚创建的错题；`/api/mcp/clients` 的 token / endpoint / `mcp_manage_url` / `skill_url` 与配置一致，4 份 `setup_prompts`（generic / vscode / commandcode / opencode）均内嵌真实端点、token 与 `/api/skill` 地址；
10. `POST /api/shutdown` 优雅退出：退出码 0、HTTP 端口释放；
11. 退出后数据库完整：105 个锁定大类种子 + 自检题可读、`PRAGMA journal_mode=delete`、`PRAGMA integrity_check=ok`，`data/` 下无 `-wal` / `-shm` / `-journal` 残留；
12. 将整个便携目录 `DriveA → DriveB` 重命名（模拟移动硬盘换盘符 / 换电脑），仅凭 exe 再次启动成功；
13. 搬迁后 `/api/info.data_dir` 跟随 exe 新路径变化，`data/config.json` 与 `mcpToken` 原样保留（未重置）；
14. 搬迁后历史错题完整保留（REST 读取内容一致）；
15. 搬迁后热备份列表仍包含原快照且可下载（字节数一致）；
16. 搬迁后 SEA 内嵌前端仍正常响应；
17. 第二次优雅退出正常，数据库记录持久化、无日志残留、cwd 仍为空。

### 移动硬盘运行自检清单（真机手动核对）

- **准备**：把 `build/MistakeBook.exe` 单独复制到移动硬盘的一个新文件夹（目录中只需放 exe；无需 Node.js、`node_modules`、`web/dist`）。
- **首次启动**：双击 `MistakeBook.exe`（或从任意工作目录用命令行启动），确认控制台输出版本 / 网页端 / MCP / 数据目录 / 技能文件路径，并自动打开默认浏览器 `http://127.0.0.1:3210/`。若 3210 被占用：按提示关闭占用程序，或修改 exe 旁 `data/config.json` 的 `port` / 设置环境变量 `MISTAKEBOOK_PORT` 后重试。
- **数据分离核对**：确认 exe 同目录出现 `data/config.json`、`data/mistakes.db`、`data/backups/`、`skills/mistake-book/SKILL.md`；确认没有 `mistakes.db-wal` / `-shm` / `-journal`；确认启动时的工作目录没有生成任何数据文件。
- **MCP / 技能接入**：打开网页左侧「MCP 管理」页（`/mcp-manage`），优先在顶部「快速配置提示词（Setup Prompt）」选择目标客户端 → 复制代码块 → 发给 AI 让其自动写配置、安装并阅读技能、验证连接；也可手动复制三端配置（端点 `http://127.0.0.1:3210/mcp`、Bearer token 与 `data/config.json` 的 `mcpToken` 一致；重启或换端口后需更新客户端配置）；将 `skills/mistake-book/SKILL.md` 复制到 `~/.agents/skills/mistake-book/SKILL.md`（VS Code / OpenCode）或 `~/.commandcode/skills/mistake-book/SKILL.md`（Command Code）。
- **功能抽查**：录入一道带公式/图片的错题并挂载细类 → 做一次「做题模式」批注/草稿/三按钮求助 → 组卷篮导出 → 在「数据管理」页点击「一键热备份」，确认 `data/backups/` 生成新 `.db`；确认图片仅存在于 `data/mistakes.db`（`assets` 表），没有外部 `images/` 目录。
- **安全退出**：点击「优雅退出」或 `POST /api/shutdown`，等待进程结束（退出码 0）并确认 `data/` 下没有 `-journal` / `-wal` / `-shm` 文件后，再安全弹出移动硬盘。
- **换盘符 / 换电脑**：将整个便携文件夹（exe + `data/` + `skills/`）改名、移动或插到另一台电脑，双击后确认历史题目、掌握度、AI 留档、备份快照、配置与 SKILL.md 全部保留。若只在原目录覆盖新版 `MistakeBook.exe`，`data/` 与 `skills/` 不受影响。
- **分发说明**：exe 由 `node.exe` 复制并注入 SEA blob 生成，未做代码签名；首次在其他电脑运行可能出现 SmartScreen 提示（选择「仍要运行」）；需要正式签名时，可按 Node SEA 官方流程先移除旧签名、注入后使用 `signtool` 签名。

## 阶段 4 核心设计摘要

- **题干叠加批注层**：`DrawingCanvas.vue` + `PracticeToolbar.vue` 透明画布直接覆盖在题干渲染层之上；Pointer Events + `perfect-freehand`，支持压感笔锋（`pointerType === 'pen'`，并兼容 iPadOS `Touch.touchType === 'stylus'` 的时序 + touchType 检测）、钢笔 / 荧光笔 / 橡皮（`destination-out`，不损伤纸张底色）/ 自定义颜色与粗细 / 撤销 / 重做 / 清空 / 「仅触控笔绘制」防手掌误触开关。
- **归一化矢量笔迹 + 自动入库**：所有点以 `[nx, ny, pressure]` 归一化存储，窗口尺寸变化不失真；笔迹变更 650ms 防抖后序列化为 `{ version: 1, strokes }` 上传 `assets`（`annotation_json` / 每页 `draft_json`，按 sha256 去重），本机 `localStorage` 仅记录 asset 引用；再次进入同一题自动拉取 JSON 恢复继续编辑（跨题切换时对异步保存返回做目标题目 ID 守卫，避免串题写入）。
- **多页草稿纸**：右侧分栏可随时打开 / 收起；支持新增页、切换页、每页独立笔迹 / 撤销 / 重做 / 清空 / JSON 自动保存；`createStrokesCanvas('paper')` 在独立透明图层绘制笔迹再叠加到纸张底（含横线 / 页边线），橡皮擦只擦笔迹。
- **打包材料**：点击「没思路 / 卡住了 / 提交」时：
  1. 用 `html-to-image` 截取 `.practice-question-render`（含 KaTeX 公式、mhchem、净化 SVG、WebP 位图），再把批注矢量渲染成透明层叠加为「题干叠加批注合成图」PNG（失败时回退白底 + 批注覆盖图）；上传 `annotation_png`；
  2. 上传 `annotation_json`（无笔迹则 null）；
  3. 遍历所有非空草稿页：确保 JSON 已上传（`draft_json`）、渲染纸张底 PNG（`draft_png`），生成 `draft_pages: [{ page_index, json_asset_id, png_asset_id }]`；
  4. `POST /api/ai-requests` 创建求助请求（后端自动推导 `draft_png_asset_ids`），广播 SSE；页面按「等待 AI 接单 → 正在批改 → 已回复」实时回显，并带 2.5s 轮询兜底。
- **三按钮与确认卡**：`没思路` / `卡住了` / `提交` 期间禁用重复发送；等待中可「补充留言」（`POST /api/ai-requests/:id/note` 向 `user_note` 追加 `[补充] …`）或「取消请求」；收到 `answered` 后展示 AI 回复（MathMarkdown 渲染）、建议错因 / 建议与生效掌握度、规则钳制提示（`rule_adjusted`）、按钮历史与落档次数；确认卡支持手动调整掌握度（`PATCH /api/questions/:id`），可「继续修改作答」或「完成本轮并清空画布」。
- **组卷与导出**：搜索页卡片 / 浏览页均可加入 / 移出组卷篮；`ComposeView` 支持原生拖拽 + 上下按钮调整题序、卷头标题、每题预留空白作答区高度（mm）、独立勾选关键思路 / 标准答案 / 错因与来源 / 知识点标签。屏幕端直接显示 A4 WYSIWYG 纸面预览（`ComposePrintDocument` 固定白底深色文字覆盖 CSS 变量，暗色主题下也正确）；`@media print` + `@page A4` 隐藏导航 / 顶栏 / 控件，`.print-question`、公式 / SVG / 图片 / 表格设置 `break-inside: avoid`，点击「打印 / 导出 PDF」即可另存为矢量 PDF。
- **Markdown 导出**：`utils/export-markdown.ts` 用 `fflate` 纯 JS 打包：ZIP 模式输出 `卷名.md + assets/`（`content_svg` / `key_idea_svg` / `standard_answer_svg` 写成 `.svg`，数据库 WebP / PNG 位图原样放入，Markdown 使用相对路径零断链）；单文件模式 `<svg>` 直接内联、位图转 Base64 Data URI。
- **验证**：`npm run typecheck`（server + web）0 错误；`npm run build:web` 成功（新增 `html-to-image` 动态分包与 `fflate`）；`npm test` 36/36 通过（后端 27 项 + TUI 5 项 + MD 导入 4 项）。

## 阶段 3 前端摘要

- **RizUI 优先 + 必要自建组件**：侧边导航 `rizui_nav`、`rizui_card`、`rizui_button`、`rizui_dialog`、`rizui_dropdown`、`rizui_text`、`rizui_checkbox`、`rizui_infobox`、`rizui_toast`、`rizui_code`、`openURL` 全部按已核对源码/声明使用；表格、多选知识点面板、画布（阶段 4）、日期与三态筛选等 RizUI 未覆盖处用原生 / 自定义组件补充。全局样式复用 `--rz-bg / --rz-text / --rz-border / --rizui_themecolor` 等语义变量，自动跟随亮 / 暗色。
- **公式与 SVG 安全渲染管线**：`utils/markdown.ts` 先将 `$...$` / `$$...$$` / `\(...\)` / `\[...\]` 抽取为占位符（保护 LaTeX 反斜杠 / 下划线不被 Markdown 破坏），`marked` 解析后经 `DOMPurify` 净化，再回填 KaTeX（`mhchem` 扩展支持 `\ce{}` / `\pu{}`，`trust:false`）产物；`SafeSvg.vue` 用 DOMPurify SVG profile 并禁用 `script / foreignObject / animate / set` 与事件属性。
- **搜索与管理**：`SearchView.vue` 支持全文关键词（与后端相同的 ≥3 字 FTS5 / 短词 LIKE 回退）、科目↔题型联动、错因（含「更好解法」一键筛选）、知识点大类 / 细类多选、掌握度操作符（`=` / `<` / `≤` / `>` / `≥` / 区间）、是否含图 / SVG、创建日期区间、排序与分页；`ui_apply_filters` 可实时回填。
- **录入 / 编辑**：`QuestionEditView.vue` 左侧表单 + 右侧实时预览(题干 / 关键思路 / 标准答案 / 错因备注)，顶部支持「从 MD 模板导入」（详见 MD Import 章节）；`ImageUploader.vue` 先用 Canvas 压缩为 WebP（长边 ≤1600px，失败回退 PNG）再 `POST /api/assets`（后端按 `(sha256, kind)` 去重）；`KnowledgeSelector.vue` 强制从已有「大类—细类」中选择细类。
- **浏览模式**：`QuestionBrowseView.vue` 默认折叠「关键思路」「标准答案」，支持逐项或一键全部展开 / 收起；底部折叠 `attempt_logs` 留档，展示按钮历史、错因、建议 / 生效分值、批注合成图与各页草稿纸图（`/api/assets/:id` 新窗口查看）及 AI 点评全文；支持 `ui_open_question` 的展开 / 收起参数。
- **知识点 / 回收站 / 数据管理**：`TagsView.vue` 按科目与册别展示锁定大类（`is_locked` 只读标识），支持细类新增 / 重命名 / 同大类合并去重 / 未引用删除，并列出待确认细类申请；`RecycleBinView.vue` 支持恢复、彻底删除、清空回收站并显示 GC 释放统计；`DataView.vue` 提供热备份 / 下载 / 恢复（确认 + 安全备份回滚提示）、孤立资源清理、VACUUM、服务信息与优雅退出（MCP 三端配置与 Setup Prompt 已移至独立 `McpView.vue`「MCP 管理」页，见上方功能完善章节）。
- **SSE 实时通道**：`stores/events.ts` 维护单例 `EventSource`，顶栏常驻连接状态指示灯（已连接 / 连接中 / 重连中 / 已断开，点击重连）与「细类确认」「AI 求助」提醒角标；处理 `ui_navigate / ui_apply_filters / ui_load_practice_queue / ui_open_question / ui_trigger_export_view / ai-request:* / tags:* / data:changed / system:*` 事件；待确认细类申请自动弹出确认卡（批准 / 驳回）。`PracticeView` / `ComposeView` 在阶段 4 已接入做题队列与组卷篮状态（详见上方阶段 4 摘要）。
- **验证**：`npm run typecheck`（server + web）0 错误；`npm run build:web` 成功（Vite 输出 `web/dist`，KaTeX 字体、mhchem、DOMPurify 与 riz-ui 内嵌 FontAwesome 均已打包）；后端静态托管验证 `index.html`、JS/CSS/woff2 与 SPA 路由均 200；后端测试全部通过（当前 36 项，含 TUI 与 MD 导入测试）。

## 阶段 2 核心设计摘要

- **大类锁定双保险**：`major_categories.is_locked` 恒为 1（CHECK）；`BEFORE INSERT` 仅在种子事务 `app_meta.seed_mode='1'` 时放行，`UPDATE/DELETE` 无条件 `RAISE(ABORT)`；REST 对 `/api/major-categories*` 直接 403，MCP 不提供写大类的工具。
- **FTS5**：`questions_fts` 为外部内容表（`content='questions'`，trigram 分词）；≥3 字走 `MATCH`，1–2 字回退 `LIKE`；INSERT / UPDATE（限索引字段）/ DELETE 触发器同步。
- **资源与留档**：图片、批注、草稿纸只入 `assets` 表（BLOB）；`attempt_logs` 由 `BEFORE UPDATE` 触发器保证只增不改，对资产采用 `ON DELETE RESTRICT`；`ai_requests` 额外保存 `annotation_json_asset_id` / `draft_pages_json`，以便 submit 回复自动落完整留档（旧库启动时由 `migrate.ts` 自动 `ALTER TABLE` 升级）。
- **AI 求助双通道**：`wait_next_help_request(timeout_sec)` 长轮询把最早的 pending 认领为 processing 并返回上下文 + 多模态 image content blocks；`list_pending_help_requests` / `get_help_request` / `submit_help_reply` 与 REST `GET /api/ai-requests?status=pending`、`POST /api/ai-requests/:id/reply` 共存；客户端断开会 `requeue` 回 pending。
- **掌握度规则兜底**：submit 回复落 `attempt_logs` 时按「完全做对 +1.0 / 半对或点拨后做对 +0.5 / 其他 0」执行；若本次会话含 `no_idea` 或 `stuck` 而 AI 误给 1.0，服务端钳制为实际生效 0.5，并返回 `rule_adjusted: true`。
- **备份与恢复**：`VACUUM INTO` 生成 `data/backups/mistakes-<UTC>.db`（保留策略）；恢复前自动生成 `pre-restore-*.db` 安全备份，原子替换文件、重开连接并迁移，失败自动回滚，无需重启 HTTP/MCP 服务。
- **MCP 双时代兼容**：2026-07-28 无状态协议（`server/discover`、`_meta` 必填字段、`resultType: "complete"`、`ttlMs`/`cacheScope`、`MCP-Protocol-Version` / `Mcp-Method` / `Mcp-Name` 校验、`-32020/-32022` 错误码、Origin 校验），同时兼容 2025-11-25 legacy `initialize` 握手；Bearer 令牌 constant-time 比较。
- **安全边界**：`127.0.0.1` 默认绑定 + Host 头回环校验（防 DNS rebinding）；MCP 只接受回环 Origin；`app_meta` 与 `mcpToken` 不经 `/api/info` 泄露；不存在物理硬删 MCP 工具。
