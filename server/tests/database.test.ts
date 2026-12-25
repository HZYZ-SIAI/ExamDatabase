import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  ERROR_TYPES,
  QUESTION_TYPES,
  SUBJECTS,
  type Subject,
} from '../../shared/constants.ts';
import { resolveDataDir } from '../src/paths.ts';
import { seedKnowledge } from '../src/db/seed.ts';
import { SEED_KNOWLEDGE, SEED_VERSION } from '../src/db/seed-data.ts';

const schemaSql = readFileSync(fileURLToPath(new URL('../src/db/schema.sql', import.meta.url)), 'utf8');
const seedScript = fileURLToPath(new URL('../src/db/seed.ts', import.meta.url));

const tempDirs: string[] = [];

after(() => {
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function createDb(): { db: DatabaseSync; dbPath: string } {
  const dbPath = path.join(makeTempDir('mistakebook-test-'), 'mistakes.db');
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = DELETE;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(schemaSql);
  return { db, dbPath };
}

function count(db: DatabaseSync, sql: string, ...params: Array<string | number>): number {
  const row = db.prepare(sql).get(...params) as { n: number | bigint };
  return Number(row.n);
}

test('schema 应用成功：journal_mode = DELETE、foreign_keys = ON、关键对象齐全', () => {
  const { db } = createDb();
  try {
    const journal = db.prepare('PRAGMA journal_mode').get() as { journal_mode: string };
    assert.equal(journal.journal_mode, 'delete');

    const fk = db.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number };
    assert.equal(Number(fk.foreign_keys), 1);

    const names = (db.prepare("SELECT name FROM sqlite_master ORDER BY name").all() as Array<{ name: string }>).map(
      (row) => row.name,
    );

    for (const required of [
      'app_meta',
      'assets',
      'major_categories',
      'minor_categories',
      'questions',
      'questions_fts',
      'attempt_logs',
      'ai_requests',
      'pending_tag_approvals',
      'question_tags',
      'trg_major_categories_block_insert',
      'trg_major_categories_block_update',
      'trg_major_categories_block_delete',
      'trg_questions_fts_insert',
      'trg_questions_fts_delete',
      'trg_questions_fts_update',
      'trg_attempt_logs_block_update',
      'idx_assets_sha256',
    ]) {
      assert.ok(names.includes(required), `缺少数据库对象：${required}`);
    }

    const seedMode = db.prepare("SELECT value FROM app_meta WHERE key = 'seed_mode'").get() as { value: string };
    assert.equal(seedMode.value, '0');
  } finally {
    db.close();
  }
});

test('种子脚本写入 105 个大类与全部初始细类，且幂等', () => {
  const { db } = createDb();
  try {
    const first = seedKnowledge(db);
    const expectedMinorsBySubject: Record<Subject, number> = {
      语文: 28,
      数学: 65,
      英语: 30,
      物理: 88,
      化学: 56,
      生物: 79,
    };
    const expectedMajorsBySubject: Record<Subject, number> = {
      语文: 7,
      数学: 18,
      英语: 8,
      物理: 27,
      化学: 20,
      生物: 25,
    };

    assert.equal(first.skipped, false);
    assert.equal(first.seedVersion, SEED_VERSION);
    assert.equal(first.totalMajors, 105);
    assert.equal(first.totalMinors, 346);
    assert.equal(first.majorsInserted, 105);
    assert.equal(first.minorsInserted, 346);

    for (const subject of SUBJECTS) {
      assert.equal(
        count(db, 'SELECT COUNT(*) AS n FROM major_categories WHERE subject = ?', subject),
        expectedMajorsBySubject[subject],
        `${subject} 大类数量不符`,
      );
      assert.equal(
        count(
          db,
          `SELECT COUNT(*) AS n
             FROM minor_categories m
             JOIN major_categories c ON c.id = m.major_id
            WHERE c.subject = ?`,
          subject,
        ),
        expectedMinorsBySubject[subject],
        `${subject} 细类数量不符`,
      );
    }

    // 大类全部上锁
    assert.equal(count(db, 'SELECT COUNT(*) AS n FROM major_categories WHERE is_locked <> 1'), 0);
    // 种子细类来源标记正确
    assert.equal(count(db, "SELECT COUNT(*) AS n FROM minor_categories WHERE created_by <> 'seed'"), 0);

    // 每一条种子大类 / 细类都按册别与顺序落库
    for (const subject of SUBJECTS) {
      let expectedOrder = 0;
      for (const major of SEED_KNOWLEDGE[subject]) {
        expectedOrder += 1;
        const row = db
          .prepare(
            'SELECT id, book_label, sort_order FROM major_categories WHERE subject = ? AND name = ?',
          )
          .get(subject, major.name) as { id: number | bigint; book_label: string; sort_order: number } | undefined;
        assert.ok(row, `缺少大类：${subject} / ${major.name}`);
        assert.equal(row.book_label, major.bookLabel);
        assert.equal(Number(row.sort_order), expectedOrder);

        const minorCount = count(
          db,
          'SELECT COUNT(*) AS n FROM minor_categories WHERE major_id = ?',
          Number(row.id),
        );
        assert.equal(minorCount, major.minors.length, `${subject} / ${major.name} 细类数量不符`);
      }
    }

    const second = seedKnowledge(db);
    assert.equal(second.skipped, true);
    assert.equal(second.majorsInserted, 0);
    assert.equal(second.minorsInserted, 0);
    assert.equal(second.totalMajors, 105);
    assert.equal(second.totalMinors, 346);

    const seedVersion = db.prepare("SELECT value FROM app_meta WHERE key = 'seed_version'").get() as {
      value: string;
    };
    assert.equal(Number(seedVersion.value), SEED_VERSION);
    const seedMode = db.prepare("SELECT value FROM app_meta WHERE key = 'seed_mode'").get() as { value: string };
    assert.equal(seedMode.value, '0');
  } finally {
    db.close();
  }
});

test('大类锁定触发器：INSERT 需 seed_mode 放行，UPDATE / DELETE 永远禁止', () => {
  const { db } = createDb();
  try {
    seedKnowledge(db);

    assert.throws(
      () =>
        db
          .prepare(
            "INSERT INTO major_categories (subject, book_label, name, sort_order, is_locked) VALUES ('数学', '', '运行时新增大类', 999, 1)",
          )
          .run(),
      /major_categories is locked/,
    );

    assert.throws(
      () => db.prepare("UPDATE major_categories SET name = '改名' WHERE subject = '数学' AND name = '复数'").run(),
      /major_categories is locked/,
    );

    assert.throws(
      () => db.prepare("DELETE FROM major_categories WHERE subject = '数学' AND name = '复数'").run(),
      /major_categories is locked/,
    );

    // 显式开关也只放行 INSERT
    db.prepare("UPDATE app_meta SET value = '1' WHERE key = 'seed_mode'").run();

    const inserted = db
      .prepare(
        "INSERT INTO major_categories (subject, book_label, name, sort_order, is_locked) VALUES ('数学', '', '种子开关临时大类', 998, 1)",
      )
      .run();
    assert.equal(Number(inserted.changes), 1);

    assert.throws(
      () => db.prepare("UPDATE major_categories SET sort_order = 1 WHERE name = '种子开关临时大类'").run(),
      /major_categories is locked/,
    );
    assert.throws(
      () => db.prepare("DELETE FROM major_categories WHERE name = '种子开关临时大类'").run(),
      /major_categories is locked/,
    );

    // 即便是 seed_mode，也不能插入 is_locked = 0 的大类
    assert.throws(
      () =>
        db
          .prepare(
            "INSERT INTO major_categories (subject, book_label, name, sort_order, is_locked) VALUES ('数学', '', '未锁定大类', 997, 0)",
          )
          .run(),
      /CHECK constraint failed/,
    );

    db.prepare("UPDATE app_meta SET value = '0' WHERE key = 'seed_mode'").run();
    assert.throws(
      () =>
        db
          .prepare(
            "INSERT INTO major_categories (subject, book_label, name, sort_order, is_locked) VALUES ('数学', '', '关闸后大类', 996, 1)",
          )
          .run(),
      /major_categories is locked/,
    );

    // 细类不受大类锁影响，可正常新增
    const major = db
      .prepare("SELECT id FROM major_categories WHERE subject = '数学' AND name = '复数'")
      .get() as { id: number };
    db.prepare("INSERT INTO minor_categories (major_id, name, created_by) VALUES (?, '用户新增细类', 'user')").run(
      Number(major.id),
    );
    assert.throws(
      () => db.prepare("INSERT INTO minor_categories (major_id, name) VALUES (?, '用户新增细类')").run(Number(major.id)),
      /UNIQUE constraint failed/,
    );
    assert.throws(
      () => db.prepare("INSERT INTO minor_categories (major_id, name) VALUES (999999, '无效大类细类')").run(),
      /FOREIGN KEY constraint failed/,
    );
  } finally {
    db.close();
  }
});

test('questions：科目↔题型联动、错因枚举与 JSON 数组校验', () => {
  const { db } = createDb();
  try {
    const insert = db.prepare(
      'INSERT INTO questions (id, subject, question_type, content_md) VALUES (?, ?, ?, ?)',
    );

    let validCount = 0;
    for (const subject of SUBJECTS) {
      for (const questionType of QUESTION_TYPES[subject]) {
        insert.run(`q-${subject}-${questionType}`, subject, questionType, '题干内容');
        validCount += 1;
      }
    }
    assert.equal(validCount, 28);

    assert.throws(() => insert.run('bad-1', '数学', '古诗默写', ''), /CHECK constraint failed/);
    assert.throws(() => insert.run('bad-2', '语文', '单选题', ''), /CHECK constraint failed/);
    assert.throws(() => insert.run('bad-3', '历史', '单选题', ''), /CHECK constraint failed/);

    const updateErrorType = db.prepare('UPDATE questions SET error_type = ? WHERE id = ?');
    for (const errorType of ERROR_TYPES) {
      updateErrorType.run(errorType, 'q-语文-作文');
    }
    assert.throws(() => updateErrorType.run('粗心', 'q-语文-作文'), /CHECK constraint failed/);

    assert.throws(
      () =>
        db
          .prepare(
            "INSERT INTO questions (id, subject, question_type, content_images) VALUES ('bad-json-1', '数学', '单选题', 'not json')",
          )
          .run(),
      /CHECK constraint failed/,
    );
    assert.throws(
      () =>
        db
          .prepare(
            "INSERT INTO questions (id, subject, question_type, content_images) VALUES ('bad-json-2', '数学', '单选题', '{}')",
          )
          .run(),
      /CHECK constraint failed/,
    );
    assert.throws(
      () =>
        db
          .prepare(
            "INSERT INTO questions (id, subject, question_type, answer_images) VALUES ('bad-json-3', '数学', '单选题', '123')",
          )
          .run(),
      /CHECK constraint failed/,
    );

    db.prepare('UPDATE questions SET content_images = ? WHERE id = ?').run(
      JSON.stringify([{ asset_id: 'a1', alt: '题图', width: 800, height: 600 }]),
      'q-数学-单选题',
    );
    const stored = db.prepare("SELECT content_images FROM questions WHERE id = 'q-数学-单选题'").get() as {
      content_images: string;
    };
    assert.deepEqual(JSON.parse(stored.content_images), [
      { asset_id: 'a1', alt: '题图', width: 800, height: 600 },
    ]);
  } finally {
    db.close();
  }
});

test('questions_fts：trigram 全文索引随 INSERT / UPDATE / DELETE 触发器同步', () => {
  const { db } = createDb();
  try {
    db.prepare(
      `INSERT INTO questions
         (id, subject, question_type, content_md, key_idea_md, standard_answer_md, error_note, source)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      'q-1',
      '数学',
      '解答题',
      '已知函数在给定区间上的单调性并求参数范围',
      '导数与极值模型',
      '由导数符号判断',
      '分类讨论漏解',
      '2026 模拟卷',
    );

    const search = (matchExpression: string): string[] =>
      (
        db
          .prepare(
            `SELECT q.id AS id
               FROM questions_fts
               JOIN questions q ON q.rowid = questions_fts.rowid
              WHERE questions_fts MATCH ?
              ORDER BY bm25(questions_fts)`,
          )
          .all(matchExpression) as Array<{ id: string }>
      ).map((row) => row.id);

    // 每个索引字段均可命中（3 字及以上）
    assert.deepEqual(search('"单调性"'), ['q-1']);
    assert.deepEqual(search('"导数与极值模型"'), ['q-1']);
    assert.deepEqual(search('"导数符号"'), ['q-1']);
    assert.deepEqual(search('"分类讨论"'), ['q-1']);
    assert.deepEqual(search('"模拟卷"'), ['q-1']);

    // trigram 对少于 3 字的检索词不命中（后端需回退 LIKE）
    assert.deepEqual(search('"函数"'), []);

    // UPDATE：旧词失效、新词生效
    db.prepare("UPDATE questions SET content_md = '全新的题干内容替换' WHERE id = 'q-1'").run();
    assert.deepEqual(search('"单调性"'), []);
    assert.deepEqual(search('"全新的题干"'), ['q-1']);

    // 非索引字段更新不影响 FTS
    db.prepare("UPDATE questions SET mastery_score = 1.5 WHERE id = 'q-1'").run();
    assert.deepEqual(search('"全新的题干"'), ['q-1']);

    // 软删除仅置 deleted_at，FTS 仍可被 JOIN 过滤；硬删除（回收站清空）由触发器清理
    db.prepare("UPDATE questions SET deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = 'q-1'").run();
    assert.deepEqual(search('"全新的题干"'), ['q-1']);

    db.prepare("DELETE FROM questions WHERE id = 'q-1'").run();
    assert.deepEqual(search('"全新的题干"'), []);
  } finally {
    db.close();
  }
});

test('assets / attempt_logs / ai_requests / question_tags：外键、级联与约束', () => {
  const { db } = createDb();
  try {
    seedKnowledge(db);

    const blob = new Uint8Array([137, 80, 78, 71]);
    db.prepare(
      `INSERT INTO assets (id, kind, mime_type, sha256, size_bytes, filename, data)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run('asset-png', 'annotation_png', 'image/png', 'a'.repeat(64), blob.byteLength, 'annotation.png', blob);
    db.prepare(
      `INSERT INTO assets (id, kind, mime_type, sha256, size_bytes, filename, data)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run('asset-json', 'annotation_json', 'application/json', 'b'.repeat(64), 2, 'annotation.json', '{}');

    const stored = db.prepare('SELECT kind, size_bytes, data FROM assets WHERE id = ?').get('asset-png') as {
      kind: string;
      size_bytes: number;
      data: Uint8Array;
    };
    assert.equal(stored.kind, 'annotation_png');
    assert.equal(Number(stored.size_bytes), blob.byteLength);
    assert.deepEqual(Array.from(stored.data), Array.from(blob));

    assert.throws(
      () =>
        db
          .prepare(
            "INSERT INTO assets (id, kind, mime_type, sha256, size_bytes, data) VALUES ('bad-kind', 'other', 'text/plain', ?, 1, ?)",
          )
          .run('c'.repeat(64), new Uint8Array([1])),
      /CHECK constraint failed/,
    );
    assert.throws(
      () =>
        db
          .prepare(
            "INSERT INTO assets (id, kind, mime_type, sha256, size_bytes, data) VALUES ('bad-sha', 'draft_png', 'image/png', 'short', 1, ?)",
          )
          .run(new Uint8Array([1])),
      /CHECK constraint failed/,
    );

    db.prepare(
      "INSERT INTO questions (id, subject, question_type, content_md) VALUES ('q-fk', '数学', '解答题', '题干')",
    ).run();

    const minor = db
      .prepare(
        `SELECT m.id AS id
           FROM minor_categories m
           JOIN major_categories c ON c.id = m.major_id
          WHERE c.subject = '数学' AND c.name = '复数' AND m.name = '共轭与模'`,
      )
      .get() as { id: number };
    const minorId = Number(minor.id);

    db.prepare('INSERT INTO question_tags (question_id, minor_id) VALUES (?, ?)').run('q-fk', minorId);
    assert.throws(
      () => db.prepare('INSERT INTO question_tags (question_id, minor_id) VALUES (?, ?)').run('q-fk', 999999),
      /FOREIGN KEY constraint failed/,
    );
    // 仍被题目引用的细类不能删除
    assert.throws(
      () => db.prepare('DELETE FROM minor_categories WHERE id = ?').run(minorId),
      /FOREIGN KEY constraint failed/,
    );

    // attempt_logs：非法分值被拒绝；合法写入成功
    const insertAttempt = db.prepare(
      `INSERT INTO attempt_logs
         (id, question_id, button_history_json, annotation_json_asset_id, annotation_png_asset_id,
          draft_pages_json, ai_reply_md, suggested_error_type, score_delta, applied_score_delta)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    assert.throws(
      () =>
        insertAttempt.run(
          'attempt-bad',
          'q-fk',
          '["submit"]',
          'asset-json',
          'asset-png',
          '[]',
          '点评',
          '意外',
          0.3,
          0,
        ),
      /CHECK constraint failed/,
    );
    insertAttempt.run(
      'attempt-1',
      'q-fk',
      '["no_idea","stuck","submit"]',
      'asset-json',
      'asset-png',
      JSON.stringify([{ page_index: 0, json_asset_id: 'asset-json', png_asset_id: 'asset-png' }]),
      '批改点评',
      '卡在某个关键步骤上',
      0.5,
      0.5,
    );

    // attempt_logs 只增不改：UPDATE 被触发器拒绝
    assert.throws(
      () => db.prepare("UPDATE attempt_logs SET applied_score_delta = 1.0 WHERE id = 'attempt-1'").run(),
      /attempt_logs is append-only/,
    );

    // 被历史留档引用的资产不可直接删除（ON DELETE RESTRICT）
    assert.throws(() => db.prepare("DELETE FROM assets WHERE id = 'asset-png'").run(), /FOREIGN KEY constraint failed/);

    // ai_requests
    db.prepare(
      `INSERT INTO ai_requests (id, question_id, action_type, status, annotation_png_asset_id, attempt_log_id)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run('req-1', 'q-fk', 'submit', 'answered', 'asset-png', 'attempt-1');
    assert.throws(
      () =>
        db
          .prepare("INSERT INTO ai_requests (id, question_id, action_type) VALUES ('req-bad', 'q-fk', 'other')")
          .run(),
      /CHECK constraint failed/,
    );
    assert.throws(
      () =>
        db
          .prepare("INSERT INTO ai_requests (id, question_id, action_type) VALUES ('req-bad2', 'q-fk', 'submit')")
          .run()
          && db.prepare("UPDATE ai_requests SET status = 'unknown' WHERE id = 'req-bad2'").run(),
      /CHECK constraint failed/,
    );

    // 硬删除题目（回收站清空）：question_tags / attempt_logs / ai_requests 级联删除
    db.prepare("DELETE FROM questions WHERE id = 'q-fk'").run();
    assert.equal(count(db, "SELECT COUNT(*) AS n FROM question_tags WHERE question_id = 'q-fk'"), 0);
    assert.equal(count(db, "SELECT COUNT(*) AS n FROM attempt_logs WHERE question_id = 'q-fk'"), 0);
    assert.equal(count(db, "SELECT COUNT(*) AS n FROM ai_requests WHERE question_id = 'q-fk'"), 0);

    // 级联后资产成为孤立资源，可被 GC 删除
    db.prepare("DELETE FROM assets WHERE id = 'asset-png'").run();
    db.prepare("DELETE FROM assets WHERE id = 'asset-json'").run();
    assert.equal(count(db, 'SELECT COUNT(*) AS n FROM assets'), 0);
  } finally {
    db.close();
  }
});

test('pending_tag_approvals：subject 一致性、pending 唯一索引与状态枚举', () => {
  const { db } = createDb();
  try {
    seedKnowledge(db);
    const major = db
      .prepare("SELECT id, subject FROM major_categories WHERE subject = '数学' AND name = '复数'")
      .get() as { id: number; subject: string };

    const insert = db.prepare(
      `INSERT INTO pending_tag_approvals (id, subject, major_id, proposed_name, reason)
       VALUES (?, ?, ?, ?, ?)`,
    );
    insert.run('tag-req-1', major.subject, Number(major.id), '三角形式', '题目涉及棣莫弗定理');

    // 同大类 + 同名 pending 申请唯一
    assert.throws(
      () => insert.run('tag-req-2', major.subject, Number(major.id), '三角形式', '重复'),
      /UNIQUE constraint failed/,
    );

    // subject 必须与大类一致
    assert.throws(
      () => insert.run('tag-req-3', '物理', Number(major.id), '新细类', '错科目'),
      /subject must match the major category subject/,
    );

    assert.throws(
      () => db.prepare("UPDATE pending_tag_approvals SET status = 'unknown' WHERE id = 'tag-req-1'").run(),
      /CHECK constraint failed/,
    );

    // 驳回后允许再次提出同名申请
    db.prepare("UPDATE pending_tag_approvals SET status = 'rejected', resolved_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = 'tag-req-1'").run();
    insert.run('tag-req-4', major.subject, Number(major.id), '三角形式', '再次申请');

    // 批准后可回填 resolved_minor_id
    db.prepare(
      "INSERT INTO minor_categories (major_id, name, created_by) VALUES (?, '三角形式', 'ai_approved')",
    ).run(Number(major.id));
    const created = db
      .prepare("SELECT id FROM minor_categories WHERE major_id = ? AND name = '三角形式'")
      .get(Number(major.id)) as { id: number };
    db.prepare(
      "UPDATE pending_tag_approvals SET status = 'approved', resolved_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), resolved_minor_id = ? WHERE id = 'tag-req-4'",
    ).run(Number(created.id));

    const row = db.prepare("SELECT status, resolved_minor_id FROM pending_tag_approvals WHERE id = 'tag-req-4'").get() as {
      status: string;
      resolved_minor_id: number;
    };
    assert.equal(row.status, 'approved');
    assert.equal(Number(row.resolved_minor_id), Number(created.id));
  } finally {
    db.close();
  }
});

test('paths：开发模式定位到项目根目录的 data/（不依赖 process.cwd）', () => {
  const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  assert.equal(resolveDataDir(), path.join(projectRoot, 'data'));
});

test('seed CLI：可在指定 data 目录初始化 mistakes.db', () => {
  const dataDir = makeTempDir('mistakebook-cli-');
  const output = execFileSync(process.execPath, [seedScript, '--data-dir', dataDir], { encoding: 'utf8' });
  assert.match(output, /种子版本 v1/);
  assert.match(output, /大类 105/);

  const db = new DatabaseSync(path.join(dataDir, 'mistakes.db'));
  try {
    assert.equal(count(db, 'SELECT COUNT(*) AS n FROM major_categories'), 105);
    assert.equal(count(db, 'SELECT COUNT(*) AS n FROM minor_categories'), 346);
    const journal = db.prepare('PRAGMA journal_mode').get() as { journal_mode: string };
    assert.equal(journal.journal_mode, 'delete');
  } finally {
    db.close();
  }
});
