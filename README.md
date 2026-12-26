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
│   └── version.ts                    # 应用名 / 版本 / MCP 协议版本常量
├── server/
│   ├── tsconfig.json
│   ├── src/
│   │   ├── index.ts                  # 后端入口：配置、迁移、监听、打开浏览器、端口占用提示、优雅退出
│   │   ├── app.ts                    # HTTP 服务组装：Host 防护、静态前端、/api、/mcp、SSE
│   │   ├── paths.ts                  # data/ 与 skills/ 定位（execPath / 项目根，禁用 cwd）
│   │   ├── config.ts                 # config.json + 环境变量合并、随机 mcpToken、校验
│   │   ├── errors.ts                 # AppError 与 HTTP 错误辅助
│   │   ├── runtime.ts                # 进程内共享运行时（DbHandle / EventBus / AiRequestCenter）
│   │   ├── skills.ts                 # SEA 启动时释放 <appRoot>/skills/mistake-book/SKILL.md
│   │   ├── db/
│   │   │   ├── schema.sql            # 表结构 / 大类锁定触发器 / FTS5 同步触发器 / attempt_logs 不可覆写
│   │   │   ├── seed-data.ts          # 105 大类 + 346 初始细类
│   │   │   ├── seed.ts               # 幂等种子脚本 + CLI
│   │   │   ├── sqlite.ts             # DatabaseSync / Database 版本兼容、PRAGMA、事务、DbHandle
│   │   │   └── migrate.ts            # 基线 schema + 增量列升级 + 种子 + SEA 资源读取
│   │   ├── util/
│   │   │   └── validate.ts           # 输入校验 / JSON / 日期边界 / LIKE 转义等
│   │   ├── realtime/
│   │   │   └── event-bus.ts          # SSE 客户端管理、心跳、广播、优雅关闭
│   │   ├── services/
│   │   │   ├── assets.ts             # BLOB 上传/去重/读取/孤立资源 GC/VACUUM
│   │   │   ├── questions.ts          # 错题 CRUD / 软删除 / 回收站 / FTS5 + 组合筛选
│   │   │   ├── knowledge-tags.ts     # 细类受控新增 / 审批 / 重命名 / 合并去重 / 删除保护
│   │   │   ├── ai-requests.ts        # 求助队列、长轮询认领、回复回写、attempt_logs 落库与规则兜底
│   │   │   ├── backups.ts            # VACUUM INTO 热备份、保留策略、校验、安全恢复与回滚
│   │   │   └── stats.ts              # 按科目 / 错因 / 掌握度 / 大类 / 细类统计
│   │   ├── routes/
│   │   │   └── api.ts                # REST API 路由（含 /api/events SSE、/api/assets、/api/backups 等）
│   │   └── mcp/
│   │       ├── server.ts             # Streamable HTTP：2026-07-28 无状态 + 2025-11-25 legacy
│   │       ├── tools.ts              # 19 个 MCP 工具（Schema + Handler）
│   │       └── client-configs.ts     # 三端即抄即用 MCP 配置生成
│   └── tests/
│       ├── database.test.ts          # schema / 触发器 / FTS / 种子（9 项）
│       ├── config.test.ts            # config.json / 环境变量 / 校验（3 项）
│       ├── services.test.ts          # 服务层（questions / tags / ai-requests / stats / backups 等 8 项）
│       ├── http-mcp.test.ts          # REST / SSE / MCP 双协议端到端（7 项）
│       └── helpers.ts
├── skills/
│   └── mistake-book/
│       └── SKILL.md                  # 阶段 2：知识点铁律 / 三按钮策略 / 安全边界 / 工具速查
├── scripts/
│   ├── dev.mjs                       # 并行启动后端（存在 web/vite.config.ts 时一并启动 Vite）
│   ├── build-server.mjs              # 阶段 5：esbuild 打包后端单文件 build/server.cjs
│   ├── build-exe.mjs                 # 阶段 5：Vite → esbuild → sea-config.json → SEA blob → postject → MistakeBook.exe
│   └── self-check.mjs                # 阶段 5：本地目录模拟移动硬盘运行自检（17 项）
├── build/                            # 阶段 5 构建产物（已 gitignore）
│   ├── server.cjs                    # esbuild 后端 CJS bundle（约 227 KB）
│   ├── sea-prep.blob                 # node --experimental-sea-config 生成的 SEA blob（约 2.8 MB）
│   ├── MistakeBook.exe               # 单文件可执行程序（约 90.3 MB，内嵌 78 项资源）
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
│       │   ├── QuestionCard.vue / TopBar.vue / PendingApprovalDialog.vue / ToastHost.vue
│       │   └── …
│       ├── views/
│       │   ├── SearchView.vue        # 搜索/筛选/管理（分页、删除确认、更好解法快捷筛选、组卷篮勾选）
│       │   ├── QuestionEditView.vue  # 录入/编辑 + 实时预览 + 图片上传 + 知识点挂载
│       │   ├── QuestionBrowseView.vue# 浏览模式：默认折叠关键思路/标准答案；attempt_logs 留档
│       │   ├── TagsView.vue          # 大类锁定只读；细类新增/重命名/合并/删除；待确认申请
│       │   ├── RecycleBinView.vue    # 恢复 / 彻底删除 / 清空回收站（触发 GC）
│       │   ├── DataView.vue          # 热备份/下载/恢复、GC/VACUUM、MCP 三端配置、退出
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
npm test             # node --test：27 项后端测试（数据库 / 配置 / 服务层 / HTTP+MCP）
npm run typecheck    # tsc --noEmit（server + shared + tests） && vue-tsc -p web/tsconfig.json --noEmit

npm run build:web    # Vite 构建 web/dist（由后端静态托管）
npm run dev          # 同时启动后端（:3210）与 Vite（:5173，代理 /api）
# 或者只启动后端（有 web/dist 时直接访问 http://127.0.0.1:3210/）
npm run dev:server   # 自动打开浏览器；可设 MISTAKEBOOK_AUTO_OPEN_BROWSER=false 关闭

npm run build:exe    # 阶段 5：构建单文件 build/MistakeBook.exe（含 Vite 重建；可用 -- --skip-web 复用 dist）
npm run self-check   # 阶段 5：本地目录模拟移动硬盘自检（默认 build/portable-test；可 -- --dir <目录>）
```

- 开发模式 Vite 通过 `MISTAKEBOOK_DEV_PROXY`（默认 `http://127.0.0.1:3210`）代理 `/api`（含 SSE）；生产模式由后端直接托管 `web/dist`（SPA 回退到 `index.html`，静态资源长缓存，HTML no-cache）。
- 启动后：健康检查 `GET http://127.0.0.1:3210/api/health`；MCP 端点 `POST /mcp`；三端即抄即用 MCP 配置：`GET /api/mcp/clients` 或 [docs/mcp-clients.md](docs/mcp-clients.md)；优雅退出：`POST /api/shutdown` 或「数据管理」页按钮。
- 技能文件：`skills/mistake-book/SKILL.md`；复制到 `~/.agents/skills/mistake-book/SKILL.md`（VS Code / OpenCode）或 `~/.commandcode/skills/mistake-book/SKILL.md`（Command Code）。

配置规范见 [docs/config.md](docs/config.md)；REST / SSE / 求助数据结构见 [docs/api.md](docs/api.md)。

## 阶段 5 单文件打包与移动硬盘自检

### 构建链路（本机 Node v24.15.0 + Windows）

- `npm run build:exe`（`scripts/build-exe.mjs`）一次完成：
  1. **前端**：调用 `vite build --config web/vite.config.ts` 生成最新 `web/dist`（传 `-- --skip-web` 可复用现有产物）；
  2. **后端单文件**：`scripts/build-server.mjs` 用 esbuild 将 `server/src/index.ts`（含 `shared/`）打包为 CommonJS `build/server.cjs`（约 227 KB，0 warnings；`node:*` 内置模块保持 external）。源码适配：`paths.ts` 改为惰性读取 `import.meta.url`（CJS bundle / SEA 下返回 `null`，始终走 `isSea()` + `path.dirname(process.execPath)` 分支）；`migrate.ts` 在 SEA 下优先从资源 `db/schema.sql` 读取基线 schema；`seed.ts` 的 CLI 判定在 CJS 下安全失效。
  3. **生成 `sea-config.json`**：递归扫描 `web/dist/**`，按 `web/<相对路径>` 写入 `assets`（当前 76 个前端文件 + `db/schema.sql` + `skills/mistake-book/SKILL.md`，共 78 项），前端哈希名每次重建自动更新；
  4. **SEA blob**：`node --experimental-sea-config sea-config.json` → `build/sea-prep.blob`（约 2.8 MB）；
  5. **注入 exe**：复制当前 `node.exe` 为 `build/MistakeBook.exe`，用 `postject`（devDependency）注入 `NODE_SEA_BLOB`，sentinel fuse 为 `NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2`；产物约 90.3 MB，并写入 `build/build-info.json`。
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
6. SEA 内嵌前端可访问：`/` 返回 index.html（含 `<title>MistakeBook…`、`id="app"`）、入口 JS/CSS 200、CSS 内引用的 KaTeX `.woff2` 字体 200、SPA 路由回退 `/practice` 200；
7. REST `POST /api/questions` 写入自检题成功（201），数据进入 exe 旁的 SQLite；
8. `POST /api/backups` 一键热备份（`VACUUM INTO`）成功，`data/backups/mistakes-*.db` 生成且体积与响应一致；
9. MCP Streamable HTTP（2026-07-28 无状态协议 + Bearer 鉴权 + `MCP-Protocol-Version / Mcp-Method / Mcp-Name` 校验）调用 `tools/call search_questions` 成功并返回刚创建的错题；`/api/mcp/clients` 的 token / endpoint 与配置一致；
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
- **MCP / 技能接入**：打开网页「数据管理」页，复制 VS Code / Command Code / OpenCode 配置（端点 `http://127.0.0.1:3210/mcp`、Bearer token 与 `data/config.json` 的 `mcpToken` 一致；重启或换端口后需更新客户端配置）；将 `skills/mistake-book/SKILL.md` 复制到 `~/.agents/skills/mistake-book/SKILL.md`（VS Code / OpenCode）或 `~/.commandcode/skills/mistake-book/SKILL.md`（Command Code）。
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
- **验证**：`npm run typecheck`（server + web）0 错误；`npm run build:web` 成功（新增 `html-to-image` 动态分包与 `fflate`）；`npm test` 27/27 通过（含补充留言状态校验）。

## 阶段 3 前端摘要

- **RizUI 优先 + 必要自建组件**：侧边导航 `rizui_nav`、`rizui_card`、`rizui_button`、`rizui_dialog`、`rizui_dropdown`、`rizui_text`、`rizui_checkbox`、`rizui_infobox`、`rizui_toast`、`rizui_code`、`openURL` 全部按已核对源码/声明使用；表格、多选知识点面板、画布（阶段 4）、日期与三态筛选等 RizUI 未覆盖处用原生 / 自定义组件补充。全局样式复用 `--rz-bg / --rz-text / --rz-border / --rizui_themecolor` 等语义变量，自动跟随亮 / 暗色。
- **公式与 SVG 安全渲染管线**：`utils/markdown.ts` 先将 `$...$` / `$$...$$` / `\(...\)` / `\[...\]` 抽取为占位符（保护 LaTeX 反斜杠 / 下划线不被 Markdown 破坏），`marked` 解析后经 `DOMPurify` 净化，再回填 KaTeX（`mhchem` 扩展支持 `\ce{}` / `\pu{}`，`trust:false`）产物；`SafeSvg.vue` 用 DOMPurify SVG profile 并禁用 `script / foreignObject / animate / set` 与事件属性。
- **搜索与管理**：`SearchView.vue` 支持全文关键词（与后端相同的 ≥3 字 FTS5 / 短词 LIKE 回退）、科目↔题型联动、错因（含「更好解法」一键筛选）、知识点大类 / 细类多选、掌握度操作符（`=` / `<` / `≤` / `>` / `≥` / 区间）、是否含图 / SVG、创建日期区间、排序与分页；`ui_apply_filters` 可实时回填。
- **录入 / 编辑**：`QuestionEditView.vue` 左侧表单 + 右侧实时预览（题干 / 关键思路 / 标准答案 / 错因备注）；`ImageUploader.vue` 先用 Canvas 压缩为 WebP（长边 ≤1600px，失败回退 PNG）再 `POST /api/assets`（后端按 `(sha256, kind)` 去重）；`KnowledgeSelector.vue` 强制从已有「大类—细类」中选择细类。
- **浏览模式**：`QuestionBrowseView.vue` 默认折叠「关键思路」「标准答案」，支持逐项或一键全部展开 / 收起；底部折叠 `attempt_logs` 留档，展示按钮历史、错因、建议 / 生效分值、批注合成图与各页草稿纸图（`/api/assets/:id` 新窗口查看）及 AI 点评全文；支持 `ui_open_question` 的展开 / 收起参数。
- **知识点 / 回收站 / 数据管理**：`TagsView.vue` 按科目与册别展示锁定大类（`is_locked` 只读标识），支持细类新增 / 重命名 / 同大类合并去重 / 未引用删除，并列出待确认细类申请；`RecycleBinView.vue` 支持恢复、彻底删除、清空回收站并显示 GC 释放统计；`DataView.vue` 提供热备份 / 下载 / 恢复（确认 + 安全备份回滚提示）、孤立资源清理、VACUUM、三端 MCP 配置（`rizui_code` 带复制按钮）、服务信息与优雅退出。
- **SSE 实时通道**：`stores/events.ts` 维护单例 `EventSource`，顶栏常驻连接状态指示灯（已连接 / 连接中 / 重连中 / 已断开，点击重连）与「细类确认」「AI 求助」提醒角标；处理 `ui_navigate / ui_apply_filters / ui_load_practice_queue / ui_open_question / ui_trigger_export_view / ai-request:* / tags:* / data:changed / system:*` 事件；待确认细类申请自动弹出确认卡（批准 / 驳回）。`PracticeView` / `ComposeView` 在阶段 4 已接入做题队列与组卷篮状态（详见上方阶段 4 摘要）。
- **验证**：`npm run typecheck`（server + web）0 错误；`npm run build:web` 成功（Vite 输出 `web/dist`，KaTeX 字体、mhchem、DOMPurify 与 riz-ui 内嵌 FontAwesome 均已打包）；后端静态托管验证 `index.html`、JS/CSS/woff2 与 SPA 路由均 200；后端 27 项测试全部通过。

## 阶段 2 核心设计摘要

- **大类锁定双保险**：`major_categories.is_locked` 恒为 1（CHECK）；`BEFORE INSERT` 仅在种子事务 `app_meta.seed_mode='1'` 时放行，`UPDATE/DELETE` 无条件 `RAISE(ABORT)`；REST 对 `/api/major-categories*` 直接 403，MCP 不提供写大类的工具。
- **FTS5**：`questions_fts` 为外部内容表（`content='questions'`，trigram 分词）；≥3 字走 `MATCH`，1–2 字回退 `LIKE`；INSERT / UPDATE（限索引字段）/ DELETE 触发器同步。
- **资源与留档**：图片、批注、草稿纸只入 `assets` 表（BLOB）；`attempt_logs` 由 `BEFORE UPDATE` 触发器保证只增不改，对资产采用 `ON DELETE RESTRICT`；`ai_requests` 额外保存 `annotation_json_asset_id` / `draft_pages_json`，以便 submit 回复自动落完整留档（旧库启动时由 `migrate.ts` 自动 `ALTER TABLE` 升级）。
- **AI 求助双通道**：`wait_next_help_request(timeout_sec)` 长轮询把最早的 pending 认领为 processing 并返回上下文 + 多模态 image content blocks；`list_pending_help_requests` / `get_help_request` / `submit_help_reply` 与 REST `GET /api/ai-requests?status=pending`、`POST /api/ai-requests/:id/reply` 共存；客户端断开会 `requeue` 回 pending。
- **掌握度规则兜底**：submit 回复落 `attempt_logs` 时按「完全做对 +1.0 / 半对或点拨后做对 +0.5 / 其他 0」执行；若本次会话含 `no_idea` 或 `stuck` 而 AI 误给 1.0，服务端钳制为实际生效 0.5，并返回 `rule_adjusted: true`。
- **备份与恢复**：`VACUUM INTO` 生成 `data/backups/mistakes-<UTC>.db`（保留策略）；恢复前自动生成 `pre-restore-*.db` 安全备份，原子替换文件、重开连接并迁移，失败自动回滚，无需重启 HTTP/MCP 服务。
- **MCP 双时代兼容**：2026-07-28 无状态协议（`server/discover`、`_meta` 必填字段、`resultType: "complete"`、`ttlMs`/`cacheScope`、`MCP-Protocol-Version` / `Mcp-Method` / `Mcp-Name` 校验、`-32020/-32022` 错误码、Origin 校验），同时兼容 2025-11-25 legacy `initialize` 握手；Bearer 令牌 constant-time 比较。
- **安全边界**：`127.0.0.1` 默认绑定 + Host 头回环校验（防 DNS rebinding）；MCP 只接受回环 Origin；`app_meta` 与 `mcpToken` 不经 `/api/info` 泄露；不存在物理硬删 MCP 工具。
