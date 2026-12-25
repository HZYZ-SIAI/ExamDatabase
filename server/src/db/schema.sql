-- ============================================================================
-- MistakeBook — SQLite Schema (v1)
-- ----------------------------------------------------------------------------
-- 连接初始化要求（由后端连接封装显式执行，每次打开连接都要设置）：
--   PRAGMA journal_mode = DELETE;    -- 禁用 WAL，保证单文件可安全拷贝 / 拔盘
--   PRAGMA foreign_keys = ON;
--
-- 约定：
--   * 所有时间戳均为 UTC ISO-8601 文本，格式 YYYY-MM-DDTHH:MM:SS.SSSZ
--   * 所有大二进制（图片 / 批注 / 草稿纸）只存放在 assets.data（BLOB）
--   * 列表 / 筛选 / FTS 查询严禁 SELECT assets.data
--   * major_categories 在运行时严格锁定：UPDATE / DELETE 永远禁止，
--     INSERT 仅在种子事务将 app_meta.seed_mode 置为 '1' 时放行
-- ============================================================================

PRAGMA foreign_keys = ON;

-- ----------------------------------------------------------------------------
-- app_meta — 内部元数据（不通过任何 HTTP / MCP API 暴露）
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS app_meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
) WITHOUT ROWID;

INSERT OR IGNORE INTO app_meta (key, value) VALUES ('seed_mode', '0');

-- ----------------------------------------------------------------------------
-- assets — 统一资源 BLOB 表
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS assets (
  id         TEXT PRIMARY KEY,
  kind       TEXT NOT NULL CHECK (kind IN (
               'question_image', 'answer_image',
               'annotation_png', 'annotation_json',
               'draft_png', 'draft_json'
             )),
  mime_type  TEXT NOT NULL CHECK (length(trim(mime_type)) > 0),
  sha256     TEXT NOT NULL CHECK (length(sha256) = 64),
  size_bytes INTEGER NOT NULL CHECK (size_bytes >= 0),
  filename   TEXT,
  data       BLOB NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_assets_sha256 ON assets (sha256);
CREATE INDEX IF NOT EXISTS idx_assets_kind_created ON assets (kind, created_at);

-- ----------------------------------------------------------------------------
-- major_categories — 大类（严格锁定，共 105 个种子大类，is_locked 恒为 1）
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS major_categories (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  subject    TEXT NOT NULL CHECK (subject IN ('语文', '数学', '英语', '物理', '化学', '生物')),
  book_label TEXT NOT NULL DEFAULT '',
  name       TEXT NOT NULL CHECK (length(name) > 0 AND name = trim(name)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_locked  INTEGER NOT NULL DEFAULT 1 CHECK (is_locked = 1),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (subject, name)
);

CREATE INDEX IF NOT EXISTS idx_major_categories_subject_sort
  ON major_categories (subject, sort_order);

-- 大类锁定触发器：INSERT 仅允许种子事务显式开启 seed_mode 时放行
CREATE TRIGGER IF NOT EXISTS trg_major_categories_block_insert
BEFORE INSERT ON major_categories
WHEN COALESCE((SELECT value FROM app_meta WHERE key = 'seed_mode'), '0') <> '1'
BEGIN
  SELECT RAISE(ABORT, 'major_categories is locked: INSERT is only allowed during seeding');
END;

-- 大类锁定触发器：任何时候都禁止 UPDATE（改名 / 改编号 / 改锁标记均不允许）
CREATE TRIGGER IF NOT EXISTS trg_major_categories_block_update
BEFORE UPDATE ON major_categories
BEGIN
  SELECT RAISE(ABORT, 'major_categories is locked: UPDATE is forbidden');
END;

-- 大类锁定触发器：任何时候都禁止 DELETE
CREATE TRIGGER IF NOT EXISTS trg_major_categories_block_delete
BEFORE DELETE ON major_categories
BEGIN
  SELECT RAISE(ABORT, 'major_categories is locked: DELETE is forbidden');
END;

-- ----------------------------------------------------------------------------
-- minor_categories — 细类（受控可扩展；同大类下 name 唯一）
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS minor_categories (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  major_id   INTEGER NOT NULL REFERENCES major_categories (id) ON DELETE RESTRICT,
  name       TEXT NOT NULL CHECK (length(name) > 0 AND name = trim(name)),
  created_by TEXT NOT NULL DEFAULT 'user' CHECK (created_by IN ('seed', 'user', 'ai_approved')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (major_id, name)
);

-- ----------------------------------------------------------------------------
-- questions — 错题主表（软删除：deleted_at IS NULL 表示未删除）
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS questions (
  id                  TEXT PRIMARY KEY,
  subject             TEXT NOT NULL CHECK (subject IN ('语文', '数学', '英语', '物理', '化学', '生物')),
  question_type       TEXT NOT NULL,
  content_md          TEXT NOT NULL DEFAULT '',
  content_svg         TEXT,
  content_images      TEXT NOT NULL DEFAULT '[]',
  error_type          TEXT CHECK (error_type IS NULL OR error_type IN (
                        '意外', '完全不懂思路', '卡在某个关键步骤上', '时间', '没错但是有更好的解法'
                      )),
  error_note          TEXT,
  key_idea_md         TEXT,
  key_idea_svg        TEXT,
  standard_answer_md  TEXT,
  standard_answer_svg TEXT,
  answer_images       TEXT NOT NULL DEFAULT '[]',
  source              TEXT,
  mastery_score       REAL NOT NULL DEFAULT 0,
  attempt_count       INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  last_practiced_at   TEXT,
  created_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at          TEXT,
  -- 科目 ↔ 题型严格枚举联动
  CHECK (
    (subject = '语文' AND question_type IN (
      '古诗默写', '文言文阅读理解', '语言文字运用', '实用类阅读', '文学类阅读', '诗歌鉴赏', '作文'
    ))
    OR (subject = '数学' AND question_type IN ('单选题', '多选题', '填空题', '解答题'))
    OR (subject = '英语' AND question_type IN (
      '阅读理解', '七选五', '完形填空', '语法填空', '小作文', '读后续写'
    ))
    OR (subject = '物理' AND question_type IN ('单选题', '多选题', '实验题', '解答题'))
    OR (subject = '化学' AND question_type IN ('单选题', '工艺流程', '有机合成', '数据分析', '实验操作'))
    OR (subject = '生物' AND question_type IN ('单选题', '解答题'))
  ),
  -- JSON 字段必须是合法 JSON 数组
  CHECK (CASE WHEN json_valid(content_images) THEN json_type(content_images) = 'array' ELSE 0 END),
  CHECK (CASE WHEN json_valid(answer_images) THEN json_type(answer_images) = 'array' ELSE 0 END)
);

CREATE INDEX IF NOT EXISTS idx_questions_deleted ON questions (deleted_at);
CREATE INDEX IF NOT EXISTS idx_questions_subject_type ON questions (subject, question_type);
CREATE INDEX IF NOT EXISTS idx_questions_error_type ON questions (error_type);
CREATE INDEX IF NOT EXISTS idx_questions_mastery ON questions (mastery_score);
CREATE INDEX IF NOT EXISTS idx_questions_created_at ON questions (created_at);
CREATE INDEX IF NOT EXISTS idx_questions_last_practiced_at ON questions (last_practiced_at);

-- ----------------------------------------------------------------------------
-- questions_fts — FTS5 全文检索虚表（外部内容表，trigram 分词支持中文子串）
-- 索引字段：content_md / key_idea_md / standard_answer_md / error_note / source
-- 注意：查询少于 3 个字符的检索词时（如「函数」「导数」），trigram 无法命中，
--       后端应对短查询回退为 LIKE 匹配。
-- ----------------------------------------------------------------------------
CREATE VIRTUAL TABLE IF NOT EXISTS questions_fts USING fts5(
  content_md,
  key_idea_md,
  standard_answer_md,
  error_note,
  source,
  content = 'questions',
  content_rowid = 'rowid',
  tokenize = 'trigram'
);

CREATE TRIGGER IF NOT EXISTS trg_questions_fts_insert
AFTER INSERT ON questions
BEGIN
  INSERT INTO questions_fts (rowid, content_md, key_idea_md, standard_answer_md, error_note, source)
  VALUES (
    new.rowid,
    COALESCE(new.content_md, ''),
    COALESCE(new.key_idea_md, ''),
    COALESCE(new.standard_answer_md, ''),
    COALESCE(new.error_note, ''),
    COALESCE(new.source, '')
  );
END;

CREATE TRIGGER IF NOT EXISTS trg_questions_fts_delete
AFTER DELETE ON questions
BEGIN
  INSERT INTO questions_fts (questions_fts, rowid, content_md, key_idea_md, standard_answer_md, error_note, source)
  VALUES (
    'delete',
    old.rowid,
    COALESCE(old.content_md, ''),
    COALESCE(old.key_idea_md, ''),
    COALESCE(old.standard_answer_md, ''),
    COALESCE(old.error_note, ''),
    COALESCE(old.source, '')
  );
END;

CREATE TRIGGER IF NOT EXISTS trg_questions_fts_update
AFTER UPDATE OF content_md, key_idea_md, standard_answer_md, error_note, source ON questions
BEGIN
  INSERT INTO questions_fts (questions_fts, rowid, content_md, key_idea_md, standard_answer_md, error_note, source)
  VALUES (
    'delete',
    old.rowid,
    COALESCE(old.content_md, ''),
    COALESCE(old.key_idea_md, ''),
    COALESCE(old.standard_answer_md, ''),
    COALESCE(old.error_note, ''),
    COALESCE(old.source, '')
  );
  INSERT INTO questions_fts (rowid, content_md, key_idea_md, standard_answer_md, error_note, source)
  VALUES (
    new.rowid,
    COALESCE(new.content_md, ''),
    COALESCE(new.key_idea_md, ''),
    COALESCE(new.standard_answer_md, ''),
    COALESCE(new.error_note, ''),
    COALESCE(new.source, '')
  );
END;

-- ----------------------------------------------------------------------------
-- attempt_logs — 做题与 AI 批改留档表（只增不改；API 层不暴露任何更新接口）
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS attempt_logs (
  id                         TEXT PRIMARY KEY,
  question_id                TEXT NOT NULL REFERENCES questions (id) ON DELETE CASCADE,
  button_history_json        TEXT NOT NULL DEFAULT '[]',
  annotation_json_asset_id   TEXT REFERENCES assets (id) ON DELETE RESTRICT,
  annotation_png_asset_id    TEXT REFERENCES assets (id) ON DELETE RESTRICT,
  draft_pages_json           TEXT NOT NULL DEFAULT '[]',
  ai_reply_md                TEXT,
  suggested_error_type       TEXT CHECK (suggested_error_type IS NULL OR suggested_error_type IN (
                               '意外', '完全不懂思路', '卡在某个关键步骤上', '时间', '没错但是有更好的解法'
                             )),
  score_delta                REAL NOT NULL DEFAULT 0 CHECK (score_delta IN (0, 0.5, 1.0)),
  applied_score_delta        REAL NOT NULL DEFAULT 0 CHECK (applied_score_delta IN (0, 0.5, 1.0)),
  created_at                 TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (CASE WHEN json_valid(button_history_json) THEN json_type(button_history_json) = 'array' ELSE 0 END),
  CHECK (CASE WHEN json_valid(draft_pages_json) THEN json_type(draft_pages_json) = 'array' ELSE 0 END)
);

CREATE INDEX IF NOT EXISTS idx_attempt_logs_question_created
  ON attempt_logs (question_id, created_at);

-- attempt_logs 只增不改：数据库层禁止任何 UPDATE（历史留档不可覆写；
-- 删除仅允许由回收站清空题目时经外键级联发生）
CREATE TRIGGER IF NOT EXISTS trg_attempt_logs_block_update
BEFORE UPDATE ON attempt_logs
BEGIN
  SELECT RAISE(ABORT, 'attempt_logs is append-only: UPDATE is forbidden');
END;

-- ----------------------------------------------------------------------------
-- ai_requests — AI 求助与回复任务队列
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ai_requests (
  id                        TEXT PRIMARY KEY,
  question_id               TEXT NOT NULL REFERENCES questions (id) ON DELETE CASCADE,
  action_type               TEXT NOT NULL CHECK (action_type IN ('no_idea', 'stuck', 'submit')),
  status                    TEXT NOT NULL DEFAULT 'pending' CHECK (status IN (
                              'pending', 'processing', 'answered', 'expired', 'cancelled'
                            )),
  user_note                 TEXT,
  annotation_png_asset_id   TEXT REFERENCES assets (id) ON DELETE SET NULL,
  annotation_json_asset_id  TEXT REFERENCES assets (id) ON DELETE SET NULL,
  draft_png_asset_ids_json  TEXT NOT NULL DEFAULT '[]',
  draft_pages_json          TEXT NOT NULL DEFAULT '[]',
  ai_reply_md               TEXT,
  suggested_error_type      TEXT CHECK (suggested_error_type IS NULL OR suggested_error_type IN (
                              '意外', '完全不懂思路', '卡在某个关键步骤上', '时间', '没错但是有更好的解法'
                            )),
  suggested_score_delta     REAL CHECK (suggested_score_delta IS NULL OR suggested_score_delta IN (0, 0.5, 1.0)),
  attempt_log_id            TEXT REFERENCES attempt_logs (id) ON DELETE SET NULL,
  created_at                TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at                TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  answered_at               TEXT,
  CHECK (CASE WHEN json_valid(draft_png_asset_ids_json) THEN json_type(draft_png_asset_ids_json) = 'array' ELSE 0 END),
  CHECK (CASE WHEN json_valid(draft_pages_json) THEN json_type(draft_pages_json) = 'array' ELSE 0 END)
);

CREATE INDEX IF NOT EXISTS idx_ai_requests_status_created
  ON ai_requests (status, created_at);
CREATE INDEX IF NOT EXISTS idx_ai_requests_question_created
  ON ai_requests (question_id, created_at);

-- ----------------------------------------------------------------------------
-- pending_tag_approvals — AI 申请新建细类的待确认队列
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS pending_tag_approvals (
  id                 TEXT PRIMARY KEY,
  subject            TEXT NOT NULL CHECK (subject IN ('语文', '数学', '英语', '物理', '化学', '生物')),
  major_id           INTEGER NOT NULL REFERENCES major_categories (id) ON DELETE RESTRICT,
  proposed_name      TEXT NOT NULL CHECK (length(proposed_name) > 0 AND proposed_name = trim(proposed_name)),
  reason             TEXT,
  status             TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  created_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  resolved_at        TEXT,
  resolved_minor_id  INTEGER REFERENCES minor_categories (id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_pending_tag_approvals_status
  ON pending_tag_approvals (status, created_at);

-- 同一大类下，同名细类同时只允许存在一条 pending 申请
CREATE UNIQUE INDEX IF NOT EXISTS idx_pending_tag_approvals_pending_unique
  ON pending_tag_approvals (major_id, proposed_name)
  WHERE status = 'pending';

-- subject 必须与 major_id 所属大类一致
CREATE TRIGGER IF NOT EXISTS trg_pending_tag_approvals_subject_check
BEFORE INSERT ON pending_tag_approvals
FOR EACH ROW
WHEN EXISTS (SELECT 1 FROM major_categories WHERE id = NEW.major_id)
     AND NEW.subject <> (SELECT subject FROM major_categories WHERE id = NEW.major_id)
BEGIN
  SELECT RAISE(ABORT, 'pending_tag_approvals.subject must match the major category subject');
END;

-- ----------------------------------------------------------------------------
-- question_tags — 题目 ↔ 细类（多对多）
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS question_tags (
  question_id TEXT NOT NULL REFERENCES questions (id) ON DELETE CASCADE,
  minor_id    INTEGER NOT NULL REFERENCES minor_categories (id) ON DELETE RESTRICT,
  PRIMARY KEY (question_id, minor_id)
) WITHOUT ROWID;

CREATE INDEX IF NOT EXISTS idx_question_tags_minor ON question_tags (minor_id);
