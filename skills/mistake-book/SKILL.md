---
name: mistake-book
description: 操作 MistakeBook（个人高考全科错题数据库）的完整工作流与铁律：录入/检索错题、受控知识点标签、做题模式三按钮渐进求助（no_idea / stuck / submit）、AI 批改回写留档，以及通过 SSE 控制网页端（切换页面、筛选、做题队列、组卷导出）。当用户提到错题本、错题、录入错题、整理知识点、批改、没思路、卡住了、组卷或 MistakeBook 时使用。
metadata:
  author: MistakeBook
  version: "0.1.0"
---

# MistakeBook 错题数据库操作规范

本技能配合 MistakeBook 的 MCP 服务（Streamable HTTP）使用。**所有读写必须通过 MCP 工具完成**：禁止直接打开 `data/mistakes.db`、禁止手改 `data/config.json`、禁止自造不存在的删除/备份/改大类工具。

## 一、安装位置

- 仓库 / 分发副本：`MistakeBook.exe` 同目录下的 `skills/mistake-book/SKILL.md`（首次启动若缺失会自动释放一份）。
- **VS Code / OpenCode**：复制到 `~/.agents/skills/mistake-book/SKILL.md`。
- **Command Code**：复制到 `~/.commandcode/skills/mistake-book/SKILL.md`（也兼容 `~/.agents/skills/`）。
- 三端 MCP 配置 JSON 与一键 Setup Prompt 见 MistakeBook 网页端「MCP 管理」页（`/mcp-manage`）或 `docs/mcp-clients.md`；也可请求 `GET /api/mcp/clients` 获取已填入真实令牌的即抄即用配置（`vscode_portable` / `vscode_editor_managed` / `commandcode_config` / `commandcode_cli` / `opencode_config`）与 `setup_prompts`；技能原文在线地址：`GET /api/skill`。
- 网页版 AI 无法加载 MCP 时：在 MistakeBook「搜索与管理」或「录入 / 编辑错题」页面打开 **「从 MD 模板导入」** 对话框，可复制或下载其中动态生成的错题 Markdown 导入 Skill（也可请求 `GET /api/md-import/skill`，返回 `{ filename, content }`）；把网页 AI 生成的错题 Markdown 粘贴回同一对话框解析、确认 `create：` 细类后即可填入表单。

## 二、连接前提

- MistakeBook 必须正在运行（Windows 单文件 `MistakeBook.exe` 或开发模式 `npm run dev:server`）。
- MCP 端点：`http://127.0.0.1:<port>/mcp`（默认端口 `3210`，以 `data/config.json` 的 `port` 为准）。请求头必须带 `Authorization: Bearer <mcpToken>`，令牌在 `data/config.json` 的 `mcpToken` 字段。
- 协议：服务端同时支持 **2026-07-28 无状态协议**（`server/discover` + 每请求 `_meta`）与 **2025-11-25 legacy**（`initialize` 握手）。OpenCode 会自动探测 2026-07-28，无需设置 `protocol: legacy`；VS Code / Command Code 按各自配置连接即可。
- 工具调用失败时先确认：应用是否已启动、端口是否正确、令牌是否一致（401 表示令牌错误；`ECONNREFUSED` 表示应用未运行）。

## 三、核心铁律（必须遵守）

### 1. 知识点铁律（受控标签）

1. **录题或打标签前必须调用 `list_knowledge_tags(subject)`**，优先在返回结果里匹配已有的「大类（major）— 细类（minor）」。
2. **大类严格锁定**：`major_categories` 在数据库触发器与 API 双重锁定（`is_locked = 1`）。严禁新增、删除、重命名大类，也严禁尝试绕过；只能用已有 `major_id`。
3. **细类优先复用、禁止自创同义词**：例如已有 `基本不等式与配凑` 时，禁止另造 `基本不等式` / `基本不等式求最值` 等近义细类。能挂到已有细类就绝不新建。
4. **确无匹配细类时**：
   - 必须先向用户说明「现有细类为何不适用」并征得**明确同意**；
   - 只有在用户明确允许后，才可调用 `create_minor_tag(major_id, name, approved_by_user: true)` 直接建细类；
   - 未获明确同意时，只能调用 `propose_new_minor_tag(subject, major_id, proposed_name, reason)`，或 `create_minor_tag(..., approved_by_user: false)`，让申请进入 `pending_tag_approvals` 队列，等前端弹窗确认；
   - **严禁把 `approved_by_user` 设为 `true` 来代替用户同意**。
5. 一道题可挂多个「大类—细类」（`minor_ids` 数组）。`create_minor_tag` 若遇到已存在的同名细类会返回冲突，请直接改用返回信息里的已有细类 ID。

### 2. 做题三按钮渐进提示策略

查看 `wait_next_help_request` / `get_help_request` / `list_pending_help_requests` 的返回时：

- 必须先看 `action_type` 与 `session_button_history`，并**实际观察附带的 image content blocks**（题干叠加批注图 + 所有非空草稿纸页面 PNG）。严禁不看图凭空作答。
- 若请求没有图片附件，仅依据题目文本与 `user_note` 回答。

| 按钮 | action_type | 必须遵守的策略 |
| --- | --- | --- |
| 没思路 | `no_idea` | **只给破题方向**：点出该联想到的模型、公式、定理或文本线索（2–4 条简短提示）。**严禁泄露标准答案与完整推导过程**，不要直接告诉最终结论。 |
| 卡住了 | `stuck` | **先观察批注图与草稿纸图**：明确指出「哪几步做对了、哪一步卡住或偏离了方向」；然后**只提示下一步推进动作**（不直接给完整答案）。若草稿为空，给出第一步该写什么。 |
| 提交 | `submit` | **逐项核对过程与答案**：指出对错与扣分点；按**五选一**给出 `suggested_error_type`（`意外` / `完全不懂思路` / `卡在某个关键步骤上` / `时间` / `没错但是有更好的解法`）；按规则给出 `suggested_score_delta` 并调用 `submit_help_reply` 回写。 |

**掌握度增量规则（submit 时必须遵守）**：

- **完全做对**（本次练习未触发过 `no_idea` / `stuck`）→ `suggested_score_delta: 1.0`
- **半对，或经点拨（本次触发过 `no_idea` / `stuck`）后做对** → `suggested_score_delta: 0.5`
- **其他（做错 / 跳过 / 直接看答案）** → `suggested_score_delta: 0`
- 若 `session_button_history` 里包含 `no_idea` 或 `stuck`，不得给 `1.0`；即使误传 `1.0`，服务端也会按规则钳制为实际生效 `0.5`（返回 `rule_adjusted: true`）。

**回写**：所有回复统一通过 `submit_help_reply(request_id, reply_md, suggested_error_type?, suggested_score_delta?)` 完成。`submit` 回复会自动：写入不可覆写的 `attempt_logs` 留档（按钮历史、批注与草稿页、AI 点评、错因、分值）、更新题目 `mastery_score` / `attempt_count` / `last_practiced_at` / `error_type`、并通过 SSE 弹出网页端确认卡。

### 3. 安全边界

- **删除错题只调用 `soft_delete_question`**（软删除进入回收站）。本服务**没有物理硬删工具**；严禁尝试直接操作数据库、删除文件或构造 SQL。
- 数学 / 物理涉及矢量图形时，优先生成规范的 `<svg viewBox="...">...</svg>` 源码写入 `content_svg` / `key_idea_svg` / `standard_answer_svg`。不得包含 `<script>`、事件属性（`on*`）、`javascript:` 链接或 `<foreignObject>`。
- 化学方程式、离子方程式用 KaTeX mhchem：行内 `$\ce{...}$`、块级 `$$\ce{...}$$`；单位用 `$\pu{...}$`。不要把化学式写成伪 HTML 或纯文本。
- 图片 / 音频等二进制必须先 `upload_asset_base64` 拿到 `asset_id`，再在 `content_images` / `answer_images`（或求助请求）中引用；**禁止编造 `asset_id`**。上传时 `kind` 必须匹配（题干 `question_image`、答案 `answer_image`、批注 `annotation_png` / `annotation_json`、草稿 `draft_png` / `draft_json`）。
- 不调用、不实现任何修改大类的操作；不泄露 / 记录用户的 `mcpToken`。

## 四、工具速查（19 个）

### 查询与统计

- `search_questions`：FTS5 全文 + 组合筛选（`q`、`subject`、`question_type`、`error_type`、`major_ids`、`minor_ids`、`mastery_min/max/lt/gt`、`has_image`、`has_svg`、`created_from`、`created_to`、`order_by`、`order`、`limit`、`offset`）。只返回未删除题目；列表不读取 `assets.data`。`q` ≥3 字走 FTS5 trigram，1–2 字自动回退 LIKE。
- `get_question(id)`：返回 Markdown、SVG 源码、图片资源 ID、知识点标签、历次 `attempt_logs`。
- `get_stats(subject?)`：按科目 / 大类 / 细类 / 错因 / 掌握度统计薄弱点；`by_major` / `by_minor` 按平均掌握度升序，适合向用户推荐薄弱知识点。

### 录入与管理

- `create_question(...)`：必填 `subject`、`question_type`（须为该科目的合法题型），且 `content_md` / `content_svg` / `content_images` 至少一项非空；`minor_ids` 必须来自 `list_knowledge_tags`。
- `update_question(id, ...)`：局部更新；传 `null` 清空可空字段；`minor_ids` 会整体替换题目标签；也可用于手动调整 `mastery_score`。回收站中的题目需先恢复才能修改。
- `soft_delete_question(id)`：移入回收站（唯一允许的删除方式）。
- `upload_asset_base64(kind, data_base64, mime_type?, filename?)`：存 `assets` 表并在同 `kind` 下按 `sha256` 去重，返回 `asset_id`。单资源上限 20 MiB；支持 `data:image/webp;base64,...` 形式。

### 知识点（严格受控）

- `list_knowledge_tags(subject?)`：列出大类（只读 `is_locked=1`）与细类（含 `question_count`）。**录题 / 打标签前必调**。
- `propose_new_minor_tag(subject, major_id, proposed_name, reason)`：写入待确认队列，前端弹窗由用户批准 / 驳回。调用前必须先向用户说明理由并征得同意。
- `create_minor_tag(major_id, name, approved_by_user)`：只有 `approved_by_user === true` 才直接创建细类（`created_by = ai_approved`）；否则进入 `pending_tag_approvals` 等前端确认。

### 页面控制（经 SSE 实时推送到网页端）

返回 `delivered` 表示已连接网页端数量；**`delivered: 0` 说明网页端未打开**，应提示用户打开 MistakeBook 网页后再试。

- `ui_navigate(page, question_id?)`：`page` ∈ `manage`（搜索筛选与管理）/ `browse`（浏览题目）/ `practice`（做题模式）/ `compose`（组卷导出）/ `recycle`（回收站）/ `tags`（知识点管理）/ `data`（数据管理）/ `mcp`（MCP 管理与 Setup Prompt）。
- `ui_apply_filters(...)`：参数与 `search_questions` 相同，实时填入网页端搜索筛选页。
- `ui_load_practice_queue(question_ids[])`：把题目列表按顺序载入做题模式。
- `ui_open_question(question_id, expand_key_idea?, expand_standard_answer?)`：打开题目并控制「关键思路」「标准答案」展开 / 收起（布尔值；不传保持现状）。
- `ui_trigger_export_view(question_ids[])`：送入组卷篮并打开导出预览页。

### 求助队列（双通道共存）

- **通道 1（方案 B 长轮询）**：`wait_next_help_request(timeout_sec?)`（默认 25 秒，最大 300 秒；`0` 表示只检查一次）。收到请求后认领为 `processing`，返回上下文 + 多模态图片 content blocks；超时返回 `{ timed_out: true, request: null }`，可循环再次调用。适合交互式 AI 会话直接等待学生求助。
- **通道 2（定时 / 离线拉取）**：`list_pending_help_requests()` 列出 `pending` 队列 → `get_help_request(id)` 查看上下文与图片 → `submit_help_reply(...)` 回写。对应 HTTP 接口：`GET /api/ai-requests?status=pending`、`GET /api/ai-requests/:id`、`POST /api/ai-requests/:id/reply`。
- `submit_help_reply(request_id, reply_md, suggested_error_type?, suggested_score_delta?)`：写回回复；`pending` / `processing` 均可回复，已回复 / 已取消 / 已过期会返回冲突错误。

## 五、标准工作流

### A. 录入一道错题

1. 判断 `subject` 与合法 `question_type`（见下表）；不确定时先询问用户。
2. 调用 `list_knowledge_tags(subject)`，选出最贴切的 1–N 个细类 `minor_ids`。无匹配时按「知识点铁律」先征得用户同意再新建或申请。
3. 有题图 / 答案图时先 `upload_asset_base64(kind: "question_image" | "answer_image", ...)`。
4. 调用 `create_question(...)`：
   - 公式：`$...$` / `$$...$$`；化学：`$\ce{...}$`；矢量图：`<svg viewBox="...">`。
   - 错因五选一：`意外` / `完全不懂思路` / `卡在某个关键步骤上` / `时间` / `没错但是有更好的解法`。
5. 用 `get_question(id)` 复核落库结果并告知用户。

**科目 ↔ 题型合法枚举**：

- 语文：古诗默写 / 文言文阅读理解 / 语言文字运用 / 实用类阅读 / 文学类阅读 / 诗歌鉴赏 / 作文
- 数学：单选题 / 多选题 / 填空题 / 解答题
- 英语：阅读理解 / 七选五 / 完形填空 / 语法填空 / 小作文 / 读后续写
- 物理：单选题 / 多选题 / 实验题 / 解答题
- 化学：单选题 / 工艺流程 / 有机合成 / 数据分析 / 实验操作
- 生物：单选题 / 解答题

### B. 错题检索与薄弱点分析

1. 用户想找题时：先用 `search_questions`（可用短词 `q` 如「函数」自动 LIKE 回退，长词走 FTS5），再对命中题目调用 `get_question`。
2. 用户问「我哪里薄弱」时：调用 `get_stats`，结合 `by_major` / `by_minor`（平均掌握度升序）与 `by_error_type` 给出结论；需要例证时用 `search_questions` 按知识点 + 低掌握度筛选。

### C. 做题模式 AI 接线

1. 轮询或长轮询拿到求助请求（`wait_next_help_request` 或 `list_pending_help_requests` → `get_help_request`）。
2. 阅读 `action_type`、`session_button_history`、题目上下文与全部图片 blocks。
3. 按三按钮策略撰写 `reply_md`（Markdown；含公式 / 化学式约定）。
4. 调用 `submit_help_reply(request_id, reply_md, suggested_error_type?, suggested_score_delta?)`。
5. 用户可在网页端确认卡 / 题目详情手动微调掌握度；无需再调用任何「覆写留档」操作。

### D. 页面控制

- 需要让用户看到某题 / 某组题时，使用 `ui_open_question` / `ui_load_practice_queue` / `ui_trigger_export_view`；需要切换列表筛选时用 `ui_apply_filters`。
- 若返回 `delivered: 0`，明确告诉用户「请先打开 MistakeBook 网页端（默认 http://127.0.0.1:3210）」，不要反复盲发。

### E. 待确认细类申请

- AI 只负责发起 `propose_new_minor_tag` 或 `create_minor_tag(..., approved_by_user: false)`；之后由用户在前端弹窗或知识点管理页批准 / 驳回。AI 不得代替用户批准。

## 六、常见错误与处理

| 错误 / 返回 | 处理方式 |
| --- | --- |
| `MAJOR_CATEGORY_LOCKED` / 数据库触发器报错 | 大类锁定属于预期行为；改用已有大类，细类走申请 / 授权流程。 |
| `MINOR_TAG_EXISTS`（含 `existing_minor_id`） | 直接改用该已有细类 ID，不要重复申请。 |
| `INVALID_QUESTION_TYPE` / 题型不属于科目 | 按上方枚举重新选择合法的 `subject` + `question_type`。 |
| `EMPTY_QUESTION_CONTENT` | `content_md`、`content_svg`、`content_images` 至少提供一项。 |
| `INVALID_ASSET_REFERENCE` | 重新 `upload_asset_base64` 获取正确 `kind` 的 `asset_id`；不要编造 ID。 |
| `QUESTION_DELETED` | 题目在回收站，需先让用户在回收站恢复。 |
| `HELP_REQUEST_NOT_FOUND` / `HELP_REQUEST_NOT_PENDING` | 请求不存在或已被其它 AI 回复 / 取消；重新 `list_pending_help_requests` 或继续 `wait_next_help_request`。 |
| `delivered: 0`（ui_* 工具） | 网页端未连接 SSE，提示用户先打开 MistakeBook 页面。 |
| 401 Unauthorized | `mcpToken` 与 `data/config.json` 不一致；让用户核对令牌或重启应用。 |

## 七、禁止事项清单

- 禁止新增 / 修改 / 删除大类。
- 禁止未经用户明确同意传 `approved_by_user: true`，禁止自创同义细类。
- `no_idea` 回复禁止泄露标准答案或完整推导；`stuck` 回复禁止跳过「先判断对错与卡点」直接给完整解答。
- 禁止物理删除错题（不存在该工具）；只允许 `soft_delete_question`。
- 禁止伪造 `asset_id`、伪造做题记录或直接改动 `attempt_logs`。
- 禁止把 `mcpToken` 写入代码、日志或聊天回复中。
