# MistakeBook 后端 API 参考（阶段 2）

Base URL：`http://127.0.0.1:<port>`（默认端口 `3210`）。除 `/mcp` 使用 Bearer 令牌外，REST API 仅绑定本机回环地址并校验 `Host`，供同源网页端调用。

- 所有时间均为 UTC ISO-8601 文本（`YYYY-MM-DDTHH:MM:SS.SSSZ`）。
- 错误统一格式：`{ "error": { "code": "…", "message": "…", "details"?: … } }`（HTTP 状态码 400 / 403 / 404 / 409 / 413 / 500）。
- 所有返回 `data` 字段的地方仅返回元数据或按 `GET /api/assets/:id` 获取；列表 / 筛选接口从不读取 `assets.data`。
- **MCP 端点**：`POST /mcp`（Streamable HTTP，无状态；支持 2026-07-28 + 2025-11-25 legacy；鉴权 `Authorization: Bearer <config.mcpToken>`）。MCP 工具清单与客户端配置见 [mcp-clients.md](mcp-clients.md) 与 `skills/mistake-book/SKILL.md`。

## 1. 基础与元信息

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/health` | `{ ok, name, version, time }` |
| `GET` | `/api/info` | 非敏感信息：端口、`mcp_endpoint`、协议版本列表、`data_dir` / `db_path` / `backups_dir`、`backup_retention`、`started_at`（**不含令牌**） |
| `GET` | `/api/mcp/clients` | 已填入真实端口与令牌的三端即抄即用 MCP 配置与 Setup Prompt：`endpoint`、`token`、`web_url`、`mcp_manage_url`、`skill_url`、`skill_source_path`、`setup_prompts`（`generic` / `vscode` / `commandcode` / `opencode`）、`vscode_portable`、`vscode_editor_managed`、`commandcode_config`、`commandcode_cli`、`opencode_config`、`skill_paths`、`notes` |
| `GET` | `/api/skill` | 返回当前 `SKILL.md` 原文（`text/markdown; charset=utf-8`，`Cache-Control: no-store`）；供 Setup Prompt 中的 AI 在线读取并安装技能 |
| `GET` | `/api/md-import/skill` | 返回「从 Markdown 模板导入错题」专用 Skill：`{ filename: "mistakebook-md-import-skill.md", content }`；`content` 按当前数据库动态生成，写入固定科目-题型映射、错因枚举、105 个锁定大类与全部当前细类、输出模板、`科目 > 大类 > 细类` / `create：细类名称` 规则与完整示例；供录入页导入对话框复制 / 下载 |
| `POST` | `/api/shutdown` | 优雅退出：返回 `{ ok: true }` 后关闭 SSE、停止 HTTP 服务并 `close()` 数据库连接 |
| `GET` | `/api/events` | **SSE 实时通道**（见第 9 节） |

## 2. 错题（questions）

### `GET /api/questions` — 搜索 / 筛选

查询参数（均可选，`normalizeQuestionFilters` 统一校验；无效值返回 400 `INVALID_ARGUMENT`）：

| 参数 | 说明 |
| --- | --- |
| `q` | 全文关键词。按空白分词：所有词均 ≥3 字时走 `questions_fts MATCH`（trigram，多词 AND）；出现 1–2 字词时整体回退 `LIKE`（content_md / key_idea_md / standard_answer_md / error_note / source）。有关键词且未指定 `order_by` 时按 `bm25` 相关度排序。 |
| `subject` | 科目：`语文 / 数学 / 英语 / 物理 / 化学 / 生物` |
| `question_type` | 题型（必须与 `subject` 合法联动） |
| `error_type` | 错因（五选一，含「没错但是有更好的解法」） |
| `major_ids` / `minor_ids` | 知识点大类 / 细类 ID 多选（`major_ids=1,2` 或重复参数）；要求题目分别命中任一选定大类 / 细类 |
| `mastery_min` / `mastery_max` | 掌握度区间（含边界 `>=` / `<=`）；`=0` 用 `mastery_min=0&mastery_max=0` |
| `mastery_lt` / `mastery_gt` | 掌握度严格小于 / 大于（如 `<1.5` 用 `mastery_lt=1.5`） |
| `has_image` / `has_svg` | 布尔（`true/false/1/0`）：是否含位图 / SVG（题干、关键思路、标准答案任一） |
| `created_from` / `created_to` | 创建时间区间（含边界）；接受 ISO 时间或 `YYYY-MM-DD`（date-only 按 UTC 当天起止） |
| `order_by` | `created_at` / `updated_at` / `mastery_score` / `last_practiced_at` |
| `order` | `asc` / `desc`（默认 `desc`） |
| `limit` / `offset` | 默认 `20` / `0`，`limit` 最大 200 |
| `deleted` | 布尔，默认 `false`；`deleted=true` 仅返回回收站中的题目（管理 / 回收站页） |

返回：`{ items: QuestionSummary[], total, limit, offset }`。

`QuestionSummary` 字段：`id, subject, question_type, content_md, content_svg, content_images[], error_type, error_note, source, mastery_score, attempt_count, last_practiced_at, created_at, updated_at, deleted_at, has_image, has_svg, tags[]`；`tags[]` 项为 `{ major_id, major_name, book_label, subject, minor_id, minor_name }`。

### 其他错题接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `POST` | `/api/questions` | 新建。Body 字段：`subject`\*、`question_type`\*（合法联动）、`content_md` / `content_svg` / `content_images`（至少一项非空）、`answer_images`、`error_type`、`error_note`、`key_idea_md`、`key_idea_svg`、`standard_answer_md`、`standard_answer_svg`、`source`、`mastery_score`、`minor_ids[]`。图片 `asset_id` 必须存在且 `kind` 匹配（题干 `question_image` / 答案 `answer_image`）。返回 201 + `QuestionDetail`。 |
| `GET` | `/api/questions/:id` | 单题详情（含关键思路、标准答案、`answer_images`、`tags`、`attempt_logs[]`）。软删除题目也可读取。 |
| `PATCH` | `/api/questions/:id` | 局部更新（可改字段同新建 + `minor_ids` 整体替换标签；也用于手动调整 `mastery_score`）。回收站中的题目返回 409 `QUESTION_DELETED`；未知字段返回 400。 |
| `DELETE` | `/api/questions/:id` | **软删除**（仅设置 `deleted_at`，幂等）。 |
| `POST` | `/api/questions/:id/restore` | 从回收站恢复。 |
| `DELETE` | `/api/questions/:id/permanent` | 永久删除（仅允许 `deleted_at` 非空的题目；否则 409 `QUESTION_NOT_DELETED`）。级联删除 `question_tags / attempt_logs / ai_requests`，随后自动执行孤立资源 GC。返回 `{ question_id, purged_questions, deleted_assets, freed_bytes }`。 |
| `POST` | `/api/recycle-bin/empty` | 清空回收站全部软删除题目并 GC。返回 `{ purged_questions, deleted_assets, freed_bytes }`。 |

`attempt_logs[]` 项：`{ id, question_id, button_history[], annotation_json_asset_id, annotation_png_asset_id, draft_pages[], ai_reply_md, suggested_error_type, score_delta, applied_score_delta, created_at }`。

## 3. 知识点（knowledge-tags）与待确认申请

大类的任何写操作均被禁止：对 `/api/major-categories*` 的任何请求返回 403 `MAJOR_CATEGORY_LOCKED`；数据库触发器同样拦截。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/knowledge-tags?subject=` | 返回 `{ subjects: [{ subject, majors: [{ id, subject, book_label, name, sort_order, is_locked: 1, minors: [{ id, major_id, name, created_by, created_at, question_count }] }] }] }`（仅未删除题目的计数） |
| `POST` | `/api/knowledge-tags/minors` | Body：`{ major_id, name, approved_by_user? }`。`approved_by_user === true` 直接创建（`created_by = user`，201）；否则写入待确认队列（202，`{ created: false, pending: true, approval }`）。同名细类已存在返回 409 `MINOR_TAG_EXISTS`（附 `existing_minor_id`）。 |
| `PATCH` | `/api/knowledge-tags/minors/:id` | Body `{ name }` 重命名（同大类重名返回 409）。 |
| `POST` | `/api/knowledge-tags/minors/:id/merge` | Body `{ target_id }`：把 `:id` 合并进 `target_id`（须同大类）；迁移 / 去重 `question_tags` 后删除源细类。返回 `{ source_id, target_id, merged_links, removed_source_links, target }`。 |
| `DELETE` | `/api/knowledge-tags/minors/:id` | 仅未被题目引用的细类可删除；被引用返回 409 `MINOR_TAG_IN_USE`。 |
| `GET` | `/api/pending-tag-approvals?status=` | `status`：`pending`（默认）/ `approved` / `rejected` / `all`。返回 `{ items, count }`；每项含 `major_name`、`book_label`。 |
| `POST` | `/api/pending-tag-approvals/:id/approve` | 批准：创建细类（`created_by = ai_approved`）或复用同名已有细类，回填 `resolved_minor_id`。返回 `{ approval, minor, created_minor }`。已处理返回 409。 |
| `POST` | `/api/pending-tag-approvals/:id/reject` | 驳回，返回更新后的申请。 |

## 4. 资源（assets）与维护

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `POST` | `/api/assets` | Body：`{ kind, data_base64, mime_type?, filename? }`。`kind` ∈ `question_image / answer_image / annotation_png / annotation_json / draft_png / draft_json`；`data_base64` 支持 `data:<mime>;base64,...`；单资源上限 20 MiB。按 `(sha256, kind)` 去重：新建返回 201，去重命中返回 200（`deduplicated: true`）。返回元数据（`id, kind, mime_type, sha256, size_bytes, filename, created_at`），**不含 data**。 |
| `GET` | `/api/assets/:id` | 读取 BLOB。响应头：`Content-Type`（存储的 mime）、`ETag: "<sha256>"`、`Cache-Control: public, max-age=31536000, immutable`。支持 `If-None-Match` → `304`。 |
| `POST` | `/api/maintenance/gc-assets` | 清理孤立资源（未被任何题目图片引用、`attempt_logs` 资产字段、`ai_requests` 资产字段引用的 assets）。返回 `{ deleted_assets, freed_bytes }`。 |
| `POST` | `/api/maintenance/vacuum` | 执行 `VACUUM` 回收空闲页；返回 `{ size_before_bytes, size_after_bytes }`（须在事务外调用）。 |

## 5. 备份（VACUUM INTO 热备份）

备份文件位于 `data/backups/`，文件名须匹配 `^[A-Za-z0-9][A-Za-z0-9._-]*\.db$`。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `POST` | `/api/backups` | 通过 `VACUUM INTO` 生成 `mistakes-<UTC时间戳>.db`，随后按 `backupRetention` 清理最旧快照。返回 201 + `{ filename, size_bytes, created_at }`。 |
| `GET` | `/api/backups` | 返回 `{ backups: BackupInfo[]（最新在前）, retention }`。 |
| `GET` | `/api/backups/:filename/download` | 下载快照文件（`application/octet-stream` + `Content-Disposition: attachment`）。 |
| `POST` | `/api/backups/:filename/restore` | 恢复快照：校验备份 → 生成 `pre-restore-*.db` 安全备份 → 关闭旧连接 → 原子替换 `mistakes.db` → 重新打开并执行 schema 升级 / 幂等种子。失败自动用安全备份回滚。无需重启服务。返回 `{ restored, safety_backup, backups }`，并广播 SSE `system:restored` / `data:changed`。 |

## 6. AI 求助队列（ai-requests）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `POST` | `/api/ai-requests` | 创建求助请求（`pending`）。Body：`question_id`\*、`action_type`\*（`no_idea / stuck / submit`）、`user_note?`、`annotation_png_asset_id?`（kind `annotation_png`）、`annotation_json_asset_id?`（kind `annotation_json`）、`draft_png_asset_ids?: string[]`（kind `draft_png`）、`draft_pages?: [{ page_index, json_asset_id?, png_asset_id? }]`（提供时用于完整留档草稿页映射；`draft_png_asset_ids` 由其中的 png 推导）。题目必须未删除。返回 201 + 请求记录。 |
| `GET` | `/api/ai-requests?status=&question_id=&limit=` | 列表（`{ items, count }`）。`status` 为 `pending / processing / answered / expired / cancelled`；`pending / processing` 按 `created_at` 升序（先到先服务），其余倒序。每项附带 `question_subject`、`question_type`、`question_preview`、`question_deleted_at`、`image_count`。 |
| `GET` | `/api/ai-requests/:id` | 单条请求记录（解析后的 `draft_pages`、`draft_png_asset_ids` 等）。 |
| `POST` | `/api/ai-requests/:id/cancel` | 取消（仅 `pending / processing` 可取消 → `cancelled`），广播 SSE。 |
| `POST` | `/api/ai-requests/:id/reply` | Body：`{ reply_md, suggested_error_type?, suggested_score_delta? }`，等价于 MCP `submit_help_reply`。返回 `SubmitReplyResult`（见下）。 |
| `POST` | `/api/ai-requests/:id/note` | Body：`{ note }`。仅在 `pending / processing` 状态可用：把 `\n[补充] <note>` 追加到 `user_note`、更新 `updated_at` 并广播 SSE `ai-request:updated`（含 `note_appended: true`）；已回复 / 已取消返回 409。 |

**状态流转**：`pending`（等待 AI 接单）→ `processing`（通道 1 `wait_next_help_request` 认领）→ `answered`（回复）；或 `cancelled`。通道 2（`GET /api/ai-requests?status=pending` / MCP `list_pending_help_requests` → `get_help_request` → `submit_help_reply`）可直接对 `pending` 回复，无需先认领。

**回复行为**：

- 非 `submit`（`no_idea` / `stuck`）：更新请求为 `answered`，不写 `attempt_logs`，不改掌握度。
- `submit`：在事务内写入 `attempt_logs`（`button_history` = 最近一次 `attempt_logs` 之后该题全部 `ai_requests.action_type` 序列；`score_delta` = AI 建议值；`applied_score_delta` = 实际生效值）并回填 `ai_requests.attempt_log_id`；同时更新题目：
  - `mastery_score = mastery_score + applied_score_delta`
  - `attempt_count += 1`
  - `last_practiced_at = now`
  - `error_type = COALESCE(suggested_error_type, error_type)`
- **掌握度规则兜底**：若本次会话（`button_history`）包含 `no_idea` 或 `stuck` 且 `suggested_score_delta = 1.0`，服务端将 `applied_score_delta` 钳制为 `0.5`（`rule_adjusted: true`）。`suggested_score_delta` 仅接受 `0 / 0.5 / 1.0`；`suggested_error_type` 仅接受五选一错因。
- 已 `answered / cancelled / expired` 的请求再次回复返回 409 `HELP_REQUEST_NOT_PENDING`。

`SubmitReplyResult`：`{ request, attempt_log, applied_score_delta, score_delta, hint_used, rule_adjusted, mastery_score, attempt_count, question_id }`（非 submit 时 `attempt_log` 及分数字段为 `null`）。

## 7. 统计（stats）

`GET /api/stats?subject=`（可选科目过滤）返回：

```json
{
  "scope": { "subject": null },
  "threshold": { "low_mastery_below": 1.5 },
  "overall": { "total_questions": 0, "deleted_questions": 0, "avg_mastery": 0, "total_attempts": 0, "total_attempt_logs": 0, "zero_mastery_count": 0, "low_mastery_count": 0 },
  "by_subject": [{ "subject": "数学", "question_count": 0, "avg_mastery": 0, "low_mastery_count": 0 }],
  "by_error_type": [{ "error_type": "…", "count": 0 }],
  "by_mastery": [{ "mastery_score": 0, "count": 0 }],
  "by_major": [{ "major_id": 0, "subject": "数学", "major_name": "…", "book_label": "…", "question_count": 0, "avg_mastery": 0, "low_mastery_count": 0 }],
  "by_minor": [{ "minor_id": 0, "minor_name": "…", "major_id": 0, "major_name": "…", "subject": "数学", "book_label": "…", "question_count": 0, "avg_mastery": 0, "low_mastery_count": 0 }]
}
```

- 仅统计未删除题目；同一题目在同一大类下有多个细类标签时只计一次（`by_major` / `by_minor` 使用 DISTINCT 子查询）。
- `low_mastery_count` 的阈值是 `mastery_score < 1.5`；`by_major` / `by_minor` 按 `avg_mastery` 升序排列（最薄弱在前）。

## 8. 数据变更通知

所有写操作成功后广播 SSE `data:changed`（`{ entity: 'question', action: 'created' | 'updated' | 'soft_deleted' | 'restored' | 'purged' | 'attempt_recorded' | 'recycle_bin_emptied', id? }`；恢复备份为 `{ entity: 'database', action: 'restored' }`），便于前端跨标签页刷新。

## 9. SSE 实时事件（`GET /api/events?client=名字`）

响应 `Content-Type: text/event-stream`；每条事件以默认 message 事件发送：`data: {"type":"…","payload":{…},"ts":"…"}\n\n`；每 20s 发送 `: keep-alive\n\n` 心跳。客户端用 `EventSource` 的 `onmessage` 接收并按 `type` 分发（同时用于顶栏连接状态指示灯）。

| `type` | `payload` | 说明 |
| --- | --- | --- |
| `system:connected` | `{ client_id, client? }` | 建立连接后的首条事件 |
| `system:shutdown` | `{ message }` | 服务即将优雅退出 |
| `system:restored` | `{ restored, safety_backup, backups }` | 备份恢复完成 |
| `ui:navigate` | `{ page, question_id }` | 切换页面：`manage / browse / practice / compose / recycle / tags / data` |
| `ui:apply-filters` | `{ filters }` | 填入搜索词与筛选条件（字段同第 2 节查询参数） |
| `ui:load-practice-queue` | `{ question_ids }` | 载入做题队列 |
| `ui:open-question` | `{ question_id, expand_key_idea, expand_standard_answer }` | 打开题目并控制展开（`true/false/null`） |
| `ui:trigger-export-view` | `{ question_ids }` | 送入组卷篮并打开导出预览 |
| `ai-request:created` | `{ request }` | 新求助请求（网页端可显示等待状态 / 更新角标） |
| `ai-request:updated` | `{ request, attempt_log?, applied_score_delta?, score_delta?, hint_used?, rule_adjusted?, mastery_score?, attempt_count?, cancelled?, note_appended? }` | 认领 / 取消 / 补充留言 / AI 回复；收到 `answered` 时网页端弹出批改确认卡 |
| `tags:updated` | `{ action: 'created' \| 'renamed' \| 'merged' \| 'deleted', … }` | 细类发生变化，刷新知识点管理页 |
| `tags:pending` | `{ action: 'created' \| 'approved' \| 'rejected', approval }` | 待确认细类队列变化（顶栏提醒角标） |
| `data:changed` | `{ entity, action, id? }` | 数据变更，刷新当前列表 |

## 10. 多模态求助上下文（MCP `wait_next_help_request` / `get_help_request` 返回结构）

`content` 第一块是 JSON 文本（即 `structuredContent`，不含图片二进制），字段：

```json
{
  "request": { "id": "…", "question_id": "…", "action_type": "submit", "status": "processing", "user_note": "…", "annotation_png_asset_id": "…", "annotation_json_asset_id": "…", "draft_png_asset_ids": [], "draft_pages": [{ "page_index": 0, "json_asset_id": "…", "png_asset_id": "…" }], "created_at": "…" },
  "question": { "…QuestionDetail（含 tags 与 attempt_logs）…": true },
  "session_button_history": ["no_idea", "stuck", "submit"],
  "images": [{ "label": "题干叠加批注合成图（含手写批注）", "asset_id": "…", "kind": "annotation_png", "mime_type": "image/png", "size_bytes": 0 }, { "label": "草稿纸第 1 页", "…": "…" }]
}
```

紧随其后的是与 `images` 顺序一致的 `image` content blocks：`{ "type": "image", "data": "<base64>", "mimeType": "image/png" }`。
