# MistakeBook — 个人高考全科错题数据库系统

可放入移动硬盘即插即用的个人高考全科错题数据库，最终打包为免预装 Node.js 的单文件
Windows 可执行程序（`MistakeBook.exe`），并通过 MCP（Streamable HTTP）与 `SKILL.md`
接入 VS Code / Command Code / OpenCode 等外部 AI 工具。

> 当前进度：**阶段 1 已完成**（项目骨架、`package.json`、配置规范、`schema.sql`、105 大类与初始细类种子脚本、数据库测试）。阶段 2–5 待续。

## 技术栈与硬性约束

- 前端：Vue 3（`<script setup>`）+ Vite + TypeScript；`Yun-Hydrogen/riz-ui`；KaTeX + `mhchem` + 内联 SVG + DOMPurify；`perfect-freehand` + Pointer Events 手写批注。
- 后端：Node.js（锁定 **24.15.0**，最低 `>=24.0.0`）+ `node:sqlite`（无任何原生 `.node` 模块）；HTTP + SSE 实时通道；纯 JS ZIP（`fflate`）。
- 打包：Node SEA（`node --build-sea`）+ SEA assets（内嵌后端 bundle、前端 `dist/`、`SKILL.md`）。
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
├── package.json                      # 阶段 1
├── tsconfig.base.json                # 阶段 1
├── .gitignore / .env.example         # 阶段 1
├── README.md                         # 阶段 1
├── docs/
│   ├── config.md                     # 阶段 1：环境变量与 config.json 规范
│   └── config.example.json           # 阶段 1
├── shared/
│   └── constants.ts                  # 阶段 1：科目 / 题型 / 错因 / 资源类型等共享枚举
├── server/
│   ├── tsconfig.json                 # 阶段 1
│   ├── src/
│   │   ├── index.ts                  # 阶段 2：后端入口（HTTP + SSE + MCP + 打开浏览器 + 优雅退出）
│   │   ├── paths.ts                  # 阶段 1：data/ 定位
│   │   ├── config.ts                 # 阶段 2：config.json 与环境变量合并
│   │   ├── http-server.ts            # 阶段 2：HTTP 服务与静态资源
│   │   ├── db/
│   │   │   ├── schema.sql            # 阶段 1：表结构 / 锁定触发器 / FTS5 同步触发器
│   │   │   ├── seed-data.ts          # 阶段 1：105 大类 + 初始细类
│   │   │   ├── seed.ts               # 阶段 1：幂等种子脚本 + CLI
│   │   │   ├── sqlite.ts             # 阶段 2：node:sqlite 版本兼容封装（DatabaseSync / Database）
│   │   │   └── migrate.ts            # 阶段 2：schema 初始化与 FTS rebuild
│   │   ├── services/                 # 阶段 2
│   │   │   ├── assets.ts             #   BLOB 上传 / 去重 / 读取 / 孤立资源 GC
│   │   │   ├── questions.ts          #   错题 CRUD / 软删除 / FTS + 组合筛选
│   │   │   ├── knowledge-tags.ts     #   细类受控新增 / 重命名 / 合并 / 待确认队列
│   │   │   ├── attempts.ts           #   attempt_logs 与掌握度更新
│   │   │   ├── ai-requests.ts        #   求助队列与回复回写
│   │   │   ├── backups.ts            #   VACUUM INTO 热备份与保留策略
│   │   │   └── stats.ts              #   薄弱点统计
│   │   ├── routes/
│   │   │   ├── api.ts                # 阶段 2：REST API
│   │   │   └── events.ts             # 阶段 2：SSE 实时通道
│   │   ├── realtime/
│   │   │   └── event-bus.ts          # 阶段 2：前端事件总线（ui_* 指令 / 求助状态推送）
│   │   ├── mcp/
│   │   │   ├── server.ts             # 阶段 2：Streamable HTTP 无状态 JSON-RPC
│   │   │   └── tools.ts              # 阶段 2：全部 MCP 工具
│   │   └── export/
│   │       └── markdown.ts           # 阶段 4：Markdown（ZIP / 单文件 Base64）导出
│   └── tests/
│       └── database.test.ts          # 阶段 1：schema / 触发器 / FTS / 种子测试
├── web/                              # 阶段 3–4
│   ├── index.html
│   ├── vite.config.ts
│   ├── tsconfig.json
│   └── src/
│       ├── main.ts / App.vue / router.ts
│       ├── api/client.ts
│       ├── stores/                   # 全局状态、SSE 连接、组卷篮
│       ├── components/               # MathContent、SafeSvg、AnnotationLayer、DraftPaper、HelpPanel 等
│       ├── views/                    # 搜索 / 录入编辑 / 浏览 / 做题 / 组卷导出 / 知识点 / 回收站 / 数据管理
│       └── styles/                   # 全局样式与 @media print 打印样式
├── skills/
│   └── mistake-book/
│       └── SKILL.md                  # 阶段 2
├── scripts/
│   ├── dev.mjs                       # 阶段 2：并行启动后端与 Vite
│   ├── build-server.mjs              # 阶段 5：esbuild 打包后端为单文件
│   ├── build-exe.mjs                 # 阶段 5：SEA 构建 MistakeBook.exe
│   └── sea-config.json               # 阶段 5
└── data/                             # 运行时自动生成（已 gitignore）
    ├── mistakes.db
    ├── config.json
    └── backups/
```

## 阶段 1 快速验证

```powershell
npm install
npm run db:init      # 在 data/ 初始化 mistakes.db（105 大类 / 346 初始细类）
npm test             # node --test：schema、触发器、FTS5 同步、外键级联、种子幂等、CLI
npm run typecheck    # tsc --noEmit（server + shared）
```

`data/config.json` 会在阶段 2 的后端入口首次运行时自动生成；规范见 [docs/config.md](docs/config.md)。

## 关键设计摘要

- **大类锁定双保险**：`major_categories` 的 `is_locked` 恒为 `1`（CHECK 约束）；`BEFORE INSERT` 触发器仅在种子事务把 `app_meta.seed_mode` 设为 `'1'` 时放行，`BEFORE UPDATE` / `BEFORE DELETE` 无条件 `RAISE(ABORT)`。后端 API 再做一层校验。
- **FTS5**：`questions_fts` 为外部内容表（`content='questions'`），`trigram` 分词支持中文子串检索（≥3 字）；1–2 字查询由后端回退 `LIKE`。INSERT / UPDATE（限索引字段）/ DELETE 均由触发器同步。
- **资源与留档**：图片、批注、草稿纸只入 `assets` 表（BLOB）；`attempt_logs` 通过 `BEFORE UPDATE` 触发器保证只增不改、对资产的引用采用 `ON DELETE RESTRICT`（历史留档不丢图），题目硬删仅由回收站清空触发级联。
- **隔离运行时**：`app_meta` 不对外暴露；FTS 索引不包含 `assets.data`。
