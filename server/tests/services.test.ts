import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { loadRuntimeConfig } from '../src/config.ts';
import { DbHandle, openMistakeDatabase } from '../src/db/sqlite.ts';
import { EventBus } from '../src/realtime/event-bus.ts';
import type { AppRuntime } from '../src/runtime.ts';
import {
  AiRequestCenter,
  appendRequestNote,
  cancelRequest,
  createRequest,
  getHelpRequestDetail,
  getHelpRequestRich,
  listPendingRequests,
  submitHelpReply,
} from '../src/services/ai-requests.ts';
import {
  collectOrphanAssets,
  getAssetBlob,
  vacuumDatabase,
} from '../src/services/assets.ts';
import {
  createBackup,
  listBackups,
  restoreBackup,
  validateBackupDatabase,
} from '../src/services/backups.ts';
import {
  approvePendingTag,
  deleteMinorTag,
  listKnowledgeTags,
  listPendingTagApprovals,
  mergeMinorTags,
  proposeNewMinorTag,
  rejectPendingTag,
  renameMinorTag,
  requestMinorTag,
} from '../src/services/knowledge-tags.ts';
import {
  createQuestion,
  emptyRecycleBin,
  getQuestion,
  purgeQuestion,
  restoreQuestion,
  searchQuestions,
  softDeleteQuestion,
  updateQuestion,
} from '../src/services/questions.ts';
import { getStats } from '../src/services/stats.ts';
import { nowIso } from '../src/util/validate.ts';
import {
  createTestDatabase,
  findMajorId,
  findMinorId,
  sleep,
  toBase64,
  uploadTestAsset,
} from './helpers.ts';

test('questions CRUD：创建、校验、更新、软删/恢复、永久删除与孤立资源 GC', () => {
  const ctx = createTestDatabase();
  try {
    const { db } = ctx;
    const qAsset = uploadTestAsset(db, 'question_image', 'question-image-bytes', 'image/webp', 'q.webp');
    const aAsset = uploadTestAsset(db, 'answer_image', 'answer-image-bytes', 'image/webp', 'a.webp');
    const qAsset2 = uploadTestAsset(db, 'question_image', 'question-image-2');
    const dedup = uploadTestAsset(db, 'question_image', 'question-image-bytes', 'image/webp', 'q2.webp');
    assert.equal(dedup.deduplicated, true);
    assert.equal(dedup.id, qAsset.id);
    const otherKind = uploadTestAsset(db, 'draft_png', 'question-image-bytes');
    assert.equal(otherKind.deduplicated, false);
    assert.notEqual(otherKind.id, qAsset.id);

    const derivativeMinor = findMinorId(db, '数学', '一元函数的导数及其应用', '单调性与极最值');
    const monotonicMinor = findMinorId(db, '数学', '函数的概念与性质', '单调性');

    const created = createQuestion(db, {
      subject: '数学',
      question_type: '解答题',
      content_md: '已知函数 $f(x)=x^2$ 在区间上的单调性并求参数范围',
      key_idea_md: '导数与极值模型',
      standard_answer_md: '由导数符号判断',
      content_images: [{ asset_id: qAsset.id, alt: '题图', width: 800, height: 600 }],
      answer_images: [{ asset_id: aAsset.id }],
      error_type: '卡在某个关键步骤上',
      error_note: '分类讨论漏解',
      source: '2026 模拟卷',
      minor_ids: [derivativeMinor, monotonicMinor, derivativeMinor],
    });

    assert.equal(created.subject, '数学');
    assert.equal(created.question_type, '解答题');
    assert.equal(created.has_image, true);
    assert.equal(created.has_svg, false);
    assert.equal(created.mastery_score, 0);
    assert.equal(created.attempt_count, 0);
    assert.equal(created.tags.length, 2, '重复的 minor_ids 应去重');
    assert.equal(created.content_images[0]?.asset_id, qAsset.id);
    assert.deepEqual(created.attempt_logs, []);

    const fetched = getQuestion(db, created.id);
    assert.equal(fetched.answer_images[0]?.asset_id, aAsset.id);
    assert.equal(fetched.key_idea_md, '导数与极值模型');

    assert.throws(
      () => createQuestion(db, { subject: '数学', question_type: '古诗默写', content_md: 'x' }),
      /不属于科目/,
    );
    assert.throws(
      () => createQuestion(db, { subject: '数学', question_type: '解答题', content_md: '   ' }),
      /题干内容不能为空/,
    );
    assert.throws(
      () =>
        createQuestion(db, {
          subject: '数学',
          question_type: '解答题',
          content_md: 'x',
          minor_ids: [999999],
        }),
      /不存在的细类/,
    );
    assert.throws(
      () =>
        createQuestion(db, {
          subject: '数学',
          question_type: '解答题',
          content_md: 'x',
          content_images: [{ asset_id: aAsset.id }],
        }),
      /类型不符/,
    );
    assert.throws(
      () =>
        createQuestion(db, {
          subject: '数学',
          question_type: '解答题',
          content_md: 'x',
          content_images: [{ asset_id: 'does-not-exist' }],
        }),
      /类型不符/,
    );

    const updated = updateQuestion(db, created.id, {
      content_md: '更新后的题干',
      mastery_score: 2.5,
      error_type: null,
      minor_ids: [derivativeMinor],
      content_svg: '<svg viewBox="0 0 10 10"></svg>',
    });
    assert.equal(updated.content_md, '更新后的题干');
    assert.equal(updated.mastery_score, 2.5);
    assert.equal(updated.error_type, null);
    assert.equal(updated.tags.length, 1);
    assert.equal(updated.has_svg, true);
    assert.equal(updated.content_svg, '<svg viewBox="0 0 10 10"></svg>');
    assert.throws(() => updateQuestion(db, created.id, { unknown_field: 1 }), /不支持修改的字段/);
    assert.throws(() => updateQuestion(db, created.id, { subject: '语文' }), /不属于科目/);
    assert.throws(() => updateQuestion(db, created.id, { mastery_score: 'high' }), /有限数字/);

    const deleted = softDeleteQuestion(db, created.id);
    assert.ok(deleted.deleted_at);
    assert.equal(searchQuestions(db, {}).total, 0);
    assert.equal(searchQuestions(db, { deleted: true }).total, 1);
    assert.throws(() => updateQuestion(db, created.id, { mastery_score: 1 }), /回收站/);
    const restored = restoreQuestion(db, created.id);
    assert.equal(restored.deleted_at, null);
    assert.throws(() => purgeQuestion(db, created.id), /只能永久删除回收站/);

    const second = createQuestion(db, {
      subject: '数学',
      question_type: '单选题',
      content_md: '第二题',
      content_images: [{ asset_id: qAsset2.id }],
    });
    softDeleteQuestion(db, created.id);
    const purge = purgeQuestion(db, created.id);
    assert.equal(purge.purged_questions, 1);
    assert.ok(purge.deleted_assets >= 2, '被删题目引用的题图 / 答案图应作为孤立资源删除');
    assert.equal(getAssetBlob(db, qAsset.id), null);
    assert.equal(getAssetBlob(db, aAsset.id), null);
    assert.equal(getAssetBlob(db, otherKind.id), null);
    assert.ok(getAssetBlob(db, qAsset2.id));

    softDeleteQuestion(db, second.id);
    const emptied = emptyRecycleBin(db);
    assert.equal(emptied.purged_questions, 1);
    assert.ok(emptied.deleted_assets >= 1);
    assert.equal(Number((db.prepare('SELECT COUNT(*) AS n FROM questions').get() as { n: number | bigint }).n), 0);
    assert.equal(Number((db.prepare('SELECT COUNT(*) AS n FROM assets').get() as { n: number | bigint }).n), 0);
  } finally {
    ctx.cleanup();
  }
});

test('search_questions：FTS5 长词、短词 LIKE 回退、全部组合筛选与分页排序', () => {
  const ctx = createTestDatabase();
  try {
    const { db } = ctx;
    const qAsset = uploadTestAsset(db, 'question_image', 'search-image');
    const chineseMinor = findMinorId(db, '语文', '名篇名句默写', '理解/情境型默写');
    const chineseMajor = findMajorId(db, '语文', '名篇名句默写');

    const q1 = createQuestion(db, {
      subject: '数学',
      question_type: '解答题',
      content_md: '已知函数在区间上的单调性并求参数范围',
      key_idea_md: '导数与极值模型',
      standard_answer_md: '由导数符号判断',
      source: '2026 模拟卷',
      error_type: '卡在某个关键步骤上',
      content_images: [{ asset_id: qAsset.id }],
    });
    const q2 = createQuestion(db, {
      subject: '语文',
      question_type: '古诗默写',
      content_md: '劝学理解性默写句子',
      error_type: '没错但是有更好的解法',
      mastery_score: 0.5,
      minor_ids: [chineseMinor],
    });

    const search = (filters: unknown) => searchQuestions(db, filters);
    const ids = (filters: unknown): string[] => search(filters).items.map((item) => item.id);

    assert.deepEqual(ids({ q: '已知函数' }), [q1.id]);
    assert.deepEqual(ids({ q: '函数' }), [q1.id]);
    assert.deepEqual(ids({ q: '默写' }), [q2.id]);
    assert.deepEqual(ids({ q: '单调性' }), [q1.id]);
    assert.equal(search({ q: '绝不存在的词组' }).total, 0);

    assert.equal(search({ subject: '数学' }).total, 1);
    assert.equal(search({ subject: '数学', question_type: '单选题' }).total, 0);
    assert.equal(search({ question_type: '古诗默写' }).total, 1);
    assert.equal(search({ error_type: '没错但是有更好的解法' }).total, 1);
    assert.equal(search({ minor_ids: [chineseMinor] }).total, 1);
    assert.equal(search({ major_ids: [chineseMajor] }).total, 1);
    assert.equal(search({ major_ids: [chineseMajor], subject: '数学' }).total, 0);

    assert.equal(search({ mastery_min: 0, mastery_max: 0 }).total, 1);
    assert.equal(search({ mastery_lt: 0.5 }).total, 1);
    assert.equal(search({ mastery_gt: 0.5 }).total, 0);
    assert.equal(search({ mastery_min: 0.5, mastery_max: 0.5 }).total, 1);

    assert.equal(search({ has_image: true }).total, 1);
    assert.equal(search({ has_image: false }).total, 1);
    assert.equal(search({ has_svg: true }).total, 0);
    updateQuestion(db, q2.id, { content_svg: '<svg viewBox="0 0 4 4"></svg>' });
    assert.equal(search({ has_svg: true }).total, 1);
    assert.equal(search({ has_svg: false }).total, 1);

    assert.equal(search({ created_from: '2020-01-01', created_to: '2099-12-31' }).total, 2);
    assert.equal(search({ created_to: '2000-01-01' }).total, 0);

    assert.deepEqual(ids({ order_by: 'mastery_score', order: 'asc' }), [q1.id, q2.id]);
    assert.deepEqual(ids({ order_by: 'mastery_score', order: 'desc' }), [q2.id, q1.id]);

    const page = search({ limit: 1, offset: 1 });
    assert.equal(page.total, 2);
    assert.equal(page.items.length, 1);
    assert.equal(page.limit, 1);
    assert.equal(page.offset, 1);

    softDeleteQuestion(db, q1.id);
    assert.equal(search({ subject: '数学' }).total, 0);
    assert.equal(search({ subject: '数学', deleted: true }).total, 1);
    assert.equal(search({ deleted: true }).total, 1);

    assert.throws(() => search({ subject: '历史' }), /subject/);
    assert.throws(() => search({ subject: '物理', question_type: '古诗默写' }), /不属于科目/);
    assert.throws(() => search({ error_type: '粗心' }), /error_type/);
    assert.throws(() => search({ limit: 0 }), /limit/);
    assert.throws(() => search({ created_from: 'not-a-date' }), /created_from/);
  } finally {
    ctx.cleanup();
  }
});

test('knowledge-tags：细类受控新增、审批、重命名、合并去重与删除保护', () => {
  const ctx = createTestDatabase();
  try {
    const { db } = ctx;
    const mathListing = listKnowledgeTags(db, '数学');
    assert.equal(mathListing.subjects.length, 1);
    assert.equal(mathListing.subjects[0]?.majors.length, 18);
    assert.equal(
      listKnowledgeTags(db).subjects.reduce((sum, item) => sum + item.majors.length, 0),
      105,
    );

    const majorId = findMajorId(db, '数学', '复数');

    const pending = requestMinorTag(
      db,
      { major_id: majorId, name: '棣莫弗定理', approved_by_user: false },
      { createdBy: 'user' },
    );
    if (pending.created) throw new Error('未授权时不应直接创建细类');
    assert.equal(pending.pending, true);
    assert.equal(pending.already_pending, false);
    assert.equal(pending.approval.status, 'pending');
    const pendingApprovalId = pending.approval.id;

    const pendingRepeat = requestMinorTag(db, { major_id: majorId, name: '棣莫弗定理' });
    if (pendingRepeat.created) throw new Error('未授权时不应直接创建细类');
    assert.equal(pendingRepeat.already_pending, true);

    const pendingList = listPendingTagApprovals(db, 'pending');
    assert.equal(pendingList.length, 1);
    assert.equal(pendingList[0]?.major_name, '复数');
    assert.equal(pendingList[0]?.subject, '数学');

    assert.throws(
      () =>
        proposeNewMinorTag(db, {
          subject: '数学',
          major_id: majorId,
          proposed_name: '复数四则运算',
          reason: '已有细类不应重复申请',
        }),
      /已存在同名细类/,
    );
    assert.throws(
      () =>
        proposeNewMinorTag(db, {
          subject: '物理',
          major_id: majorId,
          proposed_name: '新细类 A',
          reason: '科目不匹配',
        }),
      /不匹配/,
    );

    const proposed = proposeNewMinorTag(db, {
      subject: '数学',
      major_id: majorId,
      proposed_name: '新细类 A',
      reason: '题目涉及新情境',
    });
    assert.equal(proposed.already_pending, false);
    const approved = approvePendingTag(db, proposed.approval.id);
    assert.equal(approved.created_minor, true);
    assert.equal(approved.minor.name, '新细类 A');
    assert.equal(approved.minor.created_by, 'ai_approved');
    assert.equal(approved.approval.status, 'approved');
    assert.equal(approved.approval.resolved_minor_id, approved.minor.id);
    assert.throws(() => approvePendingTag(db, proposed.approval.id), /已处理/);

    // 直接用 approved_by_user=true 批准排队中的申请（如用户明确同意后）
    const approvedLater = requestMinorTag(
      db,
      { major_id: majorId, name: '棣莫弗定理', approved_by_user: true },
      { createdBy: 'ai_approved' },
    );
    if (!approvedLater.created) throw new Error('用户明确授权后应创建细类');
    assert.equal(approvedLater.minor.name, '棣莫弗定理');
    assert.equal(approvedLater.minor.created_by, 'ai_approved');
    assert.equal(approvedLater.approval?.id, pendingApprovalId);
    assert.equal(approvedLater.approval?.status, 'approved');

    const pending2 = requestMinorTag(db, { major_id: majorId, name: '待驳回细类' });
    if (pending2.created) throw new Error('未授权时不应直接创建细类');
    const rejected = rejectPendingTag(db, pending2.approval.id);
    assert.equal(rejected.status, 'rejected');
    assert.ok(rejected.resolved_at);
    assert.throws(() => rejectPendingTag(db, pending2.approval.id), /已处理/);

    // 前端用户直接新建（approved_by_user=true）
    const direct = requestMinorTag(
      db,
      { major_id: majorId, name: '三角形式', approved_by_user: true },
      { createdBy: 'user' },
    );
    if (!direct.created) throw new Error('用户授权后应创建细类');
    assert.equal(direct.minor.created_by, 'user');
    assert.equal(direct.minor.name, '三角形式');

    assert.throws(
      () => requestMinorTag(db, { major_id: majorId, name: '三角形式', approved_by_user: true }),
      /已存在同名细类/,
    );

    const renamed = renameMinorTag(db, direct.minor.id, '三角形式与旋转');
    assert.equal(renamed.name, '三角形式与旋转');

    const m1 = findMinorId(db, '数学', '复数', '复平面几何意义');
    const m2 = findMinorId(db, '数学', '复数', '共轭与模');
    const qA = createQuestion(db, {
      subject: '数学',
      question_type: '单选题',
      content_md: '题 A',
      minor_ids: [m1, m2],
    });
    const qB = createQuestion(db, {
      subject: '数学',
      question_type: '单选题',
      content_md: '题 B',
      minor_ids: [m1],
    });
    const merged = mergeMinorTags(db, m1, m2);
    assert.equal(merged.target.id, m2);
    assert.equal(merged.target.question_count, 2);
    assert.ok(merged.merged_links >= 1);
    assert.throws(() => renameMinorTag(db, m1, 'x'), /细类不存在/);
    assert.equal(getQuestion(db, qA.id).tags.filter((tag) => tag.minor_id === m2).length, 1);
    assert.equal(getQuestion(db, qB.id).tags.filter((tag) => tag.minor_id === m2).length, 1);
    assert.throws(() => deleteMinorTag(db, m2), /仍被题目引用/);

    const unused = requestMinorTag(db, {
      major_id: majorId,
      name: '临时未用细类',
      approved_by_user: true,
    });
    if (!unused.created) throw new Error('应创建成功');
    const deleted = deleteMinorTag(db, unused.minor.id);
    assert.equal(deleted.deleted, true);

    // 待审批申请与后来重命名的已有细类同名：批准时应复用已有细类，不重复建行
    const pending3 = requestMinorTag(db, { major_id: majorId, name: '临时同名细类' });
    if (pending3.created) throw new Error('未授权时不应直接创建细类');
    const renamedToSame = requestMinorTag(db, {
      major_id: majorId,
      name: '另一个细类',
      approved_by_user: true,
    });
    if (!renamedToSame.created) throw new Error('应创建成功');
    renameMinorTag(db, renamedToSame.minor.id, '临时同名细类');
    const approveExisting = approvePendingTag(db, pending3.approval.id);
    assert.equal(approveExisting.created_minor, false);
    assert.equal(approveExisting.minor.name, '临时同名细类');
    assert.equal(approveExisting.minor.id, renamedToSame.minor.id);
  } finally {
    ctx.cleanup();
  }
});

test('AI 求助 → 回复 → attempt_logs 留档与掌握度规则（含点拨钳制）', async () => {
  const ctx = createTestDatabase();
  try {
    const { db } = ctx;
    const q = createQuestion(db, {
      subject: '数学',
      question_type: '解答题',
      content_md: '已知函数 $f(x)$ 的单调性',
      minor_ids: [findMinorId(db, '数学', '一元函数的导数及其应用', '单调性与极最值')],
    });
    const annPng = uploadTestAsset(db, 'annotation_png', 'ann-png', 'image/png', 'ann.png');
    const annJson = uploadTestAsset(db, 'annotation_json', '{"strokes":[]}', 'application/json', 'ann.json');
    const draftPng = uploadTestAsset(db, 'draft_png', 'draft-png', 'image/png', 'd0.png');
    const draftJson = uploadTestAsset(db, 'draft_json', '{"strokes":[1]}', 'application/json', 'd0.json');

    assert.throws(
      () =>
        createRequest(db, {
          question_id: q.id,
          action_type: 'stuck',
          annotation_png_asset_id: draftPng.id,
        }),
      /类型不符/,
    );
    assert.throws(() => createRequest(db, { question_id: q.id, action_type: 'unknown' }), /action_type/);

    const r1 = createRequest(db, {
      question_id: q.id,
      action_type: 'no_idea',
      user_note: '没思路',
      annotation_png_asset_id: annPng.id,
      draft_png_asset_ids: [draftPng.id],
    });
    assert.equal(r1.status, 'pending');
    const pendingList = listPendingRequests(db);
    assert.equal(pendingList.length, 1);
    assert.equal(pendingList[0]?.question_subject, '数学');
    assert.ok(pendingList[0]?.question_preview.includes('已知函数'));

    const rep1 = submitHelpReply(db, { request_id: r1.id, reply_md: '先想导数的几何意义与单调性的关系' });
    assert.equal(rep1.request.status, 'answered');
    assert.equal(rep1.attempt_log, null);
    assert.equal(rep1.mastery_score, null);
    assert.equal(getQuestion(db, q.id).mastery_score, 0);
    assert.throws(
      () => submitHelpReply(db, { request_id: r1.id, reply_md: '再次回复' }),
      /无法回复/,
    );

    createRequest(db, { question_id: q.id, action_type: 'stuck', annotation_png_asset_id: annPng.id });

    const r3 = createRequest(db, {
      question_id: q.id,
      action_type: 'submit',
      annotation_png_asset_id: annPng.id,
      annotation_json_asset_id: annJson.id,
      draft_pages: [{ page_index: 0, json_asset_id: draftJson.id, png_asset_id: draftPng.id }],
    });

    const noted = appendRequestNote(db, { request_id: r3.id, note: '第二步不确定' });
    assert.equal(noted.user_note, '[补充] 第二步不确定');
    assert.throws(
      () => appendRequestNote(db, { request_id: r1.id, note: '已经回复完毕' }),
      /无法补充留言/,
    );

    const detail = getHelpRequestDetail(db, r3.id);
    assert.equal(detail.request.action_type, 'submit');
    assert.equal(detail.question.id, q.id);
    assert.deepEqual(detail.session_button_history, ['no_idea', 'stuck', 'submit']);

    const rich = getHelpRequestRich(db, r3.id);
    assert.equal(rich.images.length, 2);
    assert.equal(rich.images[0]?.label, '题干叠加批注合成图（含手写批注）');
    assert.equal(rich.images[1]?.label, '草稿纸第 1 页');
    assert.equal(rich.image_contents.length, 2);
    assert.equal(rich.image_contents[0]?.mime_type, 'image/png');
    assert.equal(rich.image_contents[1]?.data_base64, toBase64('draft-png'));

    assert.throws(
      () => submitHelpReply(db, { request_id: r3.id, reply_md: 'x', suggested_score_delta: 0.3 }),
      /suggested_score_delta/,
    );
    assert.throws(
      () => submitHelpReply(db, { request_id: r3.id, reply_md: 'x', suggested_error_type: '粗心' }),
      /suggested_error_type/,
    );

    const rep3 = submitHelpReply(db, {
      request_id: r3.id,
      reply_md: '过程正确，但第二步漏了分类讨论。',
      suggested_error_type: '卡在某个关键步骤上',
      suggested_score_delta: 1,
    });
    assert.equal(rep3.request.status, 'answered');
    assert.ok(rep3.request.attempt_log_id);
    assert.ok(rep3.attempt_log);
    assert.deepEqual(rep3.attempt_log.button_history, ['no_idea', 'stuck', 'submit']);
    assert.equal(rep3.attempt_log.score_delta, 1);
    assert.equal(rep3.attempt_log.applied_score_delta, 0.5, '触发过 no_idea/stuck 时应钳制为 +0.5');
    assert.equal(rep3.attempt_log.annotation_json_asset_id, annJson.id);
    assert.equal(rep3.attempt_log.annotation_png_asset_id, annPng.id);
    assert.deepEqual(rep3.attempt_log.draft_pages, [
      { page_index: 0, json_asset_id: draftJson.id, png_asset_id: draftPng.id },
    ]);
    assert.equal(rep3.attempt_log.suggested_error_type, '卡在某个关键步骤上');
    assert.equal(rep3.attempt_log.ai_reply_md, '过程正确，但第二步漏了分类讨论。');
    assert.equal(rep3.rule_adjusted, true);
    assert.equal(rep3.hint_used, true);
    assert.equal(rep3.applied_score_delta, 0.5);
    assert.equal(rep3.mastery_score, 0.5);
    assert.equal(rep3.attempt_count, 1);

    const qAfter1 = getQuestion(db, q.id);
    assert.equal(qAfter1.mastery_score, 0.5);
    assert.equal(qAfter1.attempt_count, 1);
    assert.ok(qAfter1.last_practiced_at);
    assert.equal(qAfter1.error_type, '卡在某个关键步骤上');
    assert.equal(qAfter1.attempt_logs.length, 1);
    assert.equal(qAfter1.attempt_logs[0]?.id, rep3.attempt_log.id);

    await sleep(5);
    const r4 = createRequest(db, { question_id: q.id, action_type: 'submit' });
    const rep4 = submitHelpReply(db, {
      request_id: r4.id,
      reply_md: '完全正确',
      suggested_error_type: '没错但是有更好的解法',
      suggested_score_delta: 1,
    });
    assert.equal(rep4.hint_used, false);
    assert.equal(rep4.rule_adjusted, false);
    assert.equal(rep4.applied_score_delta, 1);
    assert.deepEqual(rep4.attempt_log?.button_history, ['submit']);
    assert.equal(rep4.mastery_score, 1.5);
    assert.equal(rep4.attempt_count, 2);
    assert.equal(getQuestion(db, q.id).error_type, '没错但是有更好的解法');

    const r5 = createRequest(db, { question_id: q.id, action_type: 'no_idea' });
    const cancelled = cancelRequest(db, r5.id);
    assert.equal(cancelled.status, 'cancelled');
    assert.throws(() => submitHelpReply(db, { request_id: r5.id, reply_md: 'x' }), /无法回复/);
    assert.throws(() => cancelRequest(db, r5.id), /无法取消/);

    // 软删除题目后不能再发起求助
    softDeleteQuestion(db, q.id);
    assert.throws(() => createRequest(db, { question_id: q.id, action_type: 'submit' }), /回收站/);
  } finally {
    ctx.cleanup();
  }
});

test('AiRequestCenter：waitNext 长轮询认领、超时、requeue 与订阅事件', async () => {
  const ctx = createTestDatabase();
  const events = new EventBus();
  const handle = new DbHandle(ctx.dbPath, ctx.db);
  const center = new AiRequestCenter(handle, events);
  try {
    const q = createQuestion(handle.get(), {
      subject: '生物',
      question_type: '单选题',
      content_md: '光合作用相关选择题',
    });

    const timeout = await center.waitNext(30, undefined);
    assert.equal(timeout, null);

    const ac = new AbortController();
    const waiting = center.waitNext(3000, ac.signal);
    await sleep(10);
    const created = center.create({ question_id: q.id, action_type: 'no_idea' });
    const claimed = await waiting;
    assert.ok(claimed);
    assert.equal(claimed?.id, created.id);
    assert.equal(claimed?.status, 'processing');
    assert.equal(center.list({ status: 'pending' }).length, 0);

    center.requeue(created.id);
    const pendingAgain = center.list({ status: 'pending' });
    assert.equal(pendingAgain.length, 1);
    assert.equal(pendingAgain[0]?.status, 'pending');

    const claimed2 = await center.waitNext(1000, undefined);
    assert.equal(claimed2?.id, created.id);
    assert.equal(claimed2?.status, 'processing');

    const aborted = center.waitNext(5000, ac.signal);
    ac.abort();
    assert.equal(await aborted, null);

    const result = center.submitReply({
      request_id: created.id,
      reply_md: '提示：先写光合作用反应式',
      suggested_error_type: '完全不懂思路',
      suggested_score_delta: 0,
    });
    assert.equal(result.request.status, 'answered');
    assert.equal(center.get(created.id).status, 'answered');
  } finally {
    center.close();
    events.closeAll();
    handle.close();
    ctx.cleanup();
  }
});

test('getStats：按科目、错因、掌握度、大类/细类聚合（不重复计数）', () => {
  const ctx = createTestDatabase();
  try {
    const { db } = ctx;
    const mMath1 = findMinorId(db, '数学', '函数的概念与性质', '单调性');
    const mMath2 = findMinorId(db, '数学', '函数的概念与性质', '奇偶性');
    const mMathMajor = findMajorId(db, '数学', '函数的概念与性质');
    const mChinese = findMinorId(db, '语文', '名篇名句默写', '理解/情境型默写');

    const q1 = createQuestion(db, {
      subject: '数学',
      question_type: '解答题',
      content_md: '数学题 1',
      mastery_score: 0,
      error_type: '完全不懂思路',
      minor_ids: [mMath1, mMath2],
    });
    createQuestion(db, {
      subject: '数学',
      question_type: '单选题',
      content_md: '数学题 2',
      mastery_score: 1,
      error_type: '意外',
      minor_ids: [mMath1],
    });
    createQuestion(db, {
      subject: '语文',
      question_type: '古诗默写',
      content_md: '语文题',
      mastery_score: 2,
      error_type: '时间',
      minor_ids: [mChinese],
    });

    const stats = getStats(db, {});
    assert.equal(stats.overall.total_questions, 3);
    assert.equal(stats.overall.avg_mastery, 1);
    assert.equal(stats.overall.zero_mastery_count, 1);
    assert.equal(stats.overall.low_mastery_count, 2);
    assert.equal(stats.by_subject.length, 6);

    const mathStats = stats.by_subject.find((item) => item.subject === '数学');
    assert.equal(mathStats?.question_count, 2);
    assert.equal(mathStats?.avg_mastery, 0.5);
    assert.equal(stats.by_error_type.find((item) => item.error_type === '完全不懂思路')?.count, 1);
    assert.ok(stats.by_mastery.some((item) => item.mastery_score === 0 && item.count === 1));

    const majorStat = stats.by_major.find((item) => item.major_id === mMathMajor);
    assert.equal(majorStat?.question_count, 2, '同一大类多个细类标签不应重复计数');
    assert.equal(majorStat?.avg_mastery, 0.5);
    assert.equal(majorStat?.low_mastery_count, 2);

    const minorStat = stats.by_minor.find((item) => item.minor_id === mMath1);
    assert.equal(minorStat?.question_count, 2);
    assert.equal(minorStat?.avg_mastery, 0.5);

    assert.ok((stats.by_major[0]?.avg_mastery ?? 99) <= (stats.by_major[stats.by_major.length - 1]?.avg_mastery ?? -1));

    const mathOnly = getStats(db, { subject: '数学' });
    assert.equal(mathOnly.overall.total_questions, 2);
    assert.equal(mathOnly.by_subject.length, 1);
    assert.equal(mathOnly.by_subject[0]?.subject, '数学');
    assert.throws(() => getStats(db, { subject: '历史' }), /subject/);

    softDeleteQuestion(db, q1.id);
    assert.equal(getStats(db, {}).overall.total_questions, 2);
  } finally {
    ctx.cleanup();
  }
});

test('assets：孤立资源 GC 与 VACUUM', () => {
  const ctx = createTestDatabase();
  try {
    const { db } = ctx;
    const orphan = uploadTestAsset(db, 'question_image', 'orphan-bytes');
    const used = uploadTestAsset(db, 'question_image', 'used-bytes');
    createQuestion(db, {
      subject: '物理',
      question_type: '单选题',
      content_md: '带图题',
      content_images: [{ asset_id: used.id }],
    });
    const gc = collectOrphanAssets(db);
    assert.equal(gc.deleted_assets, 1);
    assert.ok(gc.freed_bytes >= 'orphan-bytes'.length);
    assert.equal(getAssetBlob(db, orphan.id), null);
    assert.ok(getAssetBlob(db, used.id));

    const vac = vacuumDatabase(db, ctx.dbPath);
    assert.ok(vac.size_before_bytes > 0);
    assert.ok(vac.size_after_bytes > 0);
  } finally {
    ctx.cleanup();
  }
});

test('backups：VACUUM INTO 热备份、校验与恢复（含安全备份与自动回滚）', async () => {
  const ctx = createTestDatabase('mistakebook-backup-');
  let handle: DbHandle | null = null;
  let events: EventBus | null = null;
  let center: AiRequestCenter | null = null;
  try {
    const config = loadRuntimeConfig({ dataDir: ctx.dataDir, env: {} });
    handle = new DbHandle(ctx.dbPath, ctx.db);
    events = new EventBus();
    center = new AiRequestCenter(handle, events);
    const runtime: AppRuntime = {
      config,
      dbHandle: handle,
      events,
      aiRequests: center,
      startedAt: nowIso(),
      listeningPort: null,
    };
    const db = handle.get();

    createQuestion(db, { subject: '化学', question_type: '单选题', content_md: '原始题目 A' });
    const b1 = createBackup(db, config.backupsDir, config.backupRetention);
    assert.ok(b1.filename.endsWith('.db'));
    assert.ok(b1.size_bytes > 0);
    assert.equal(listBackups(config.backupsDir).length, 1);
    validateBackupDatabase(path.join(config.backupsDir, b1.filename));

    createQuestion(db, { subject: '化学', question_type: '单选题', content_md: '备份之后的新题目 B' });
    assert.equal(searchQuestions(db, {}).total, 2);

    const restored = restoreBackup(runtime, b1.filename);
    assert.equal(restored.restored, b1.filename);
    assert.ok(restored.safety_backup.startsWith('pre-restore-'));
    assert.ok(restored.backups.some((backup) => backup.filename === restored.safety_backup));

    const afterRestoreDb = handle.get();
    assert.equal(searchQuestions(afterRestoreDb, {}).total, 1);
    assert.equal(searchQuestions(afterRestoreDb, { q: '原始题目' }).total, 1);
    const journal = afterRestoreDb.prepare('PRAGMA journal_mode').get() as { journal_mode: string };
    assert.equal(journal.journal_mode, 'delete');

    const safetyPath = path.join(config.backupsDir, restored.safety_backup);
    const safetyDb = openMistakeDatabase(safetyPath);
    try {
      assert.equal(
        Number((safetyDb.prepare('SELECT COUNT(*) AS n FROM questions').get() as { n: number | bigint }).n),
        2,
        '安全备份应保留恢复前的两题',
      );
    } finally {
      safetyDb.close();
    }

    const badPath = path.join(config.backupsDir, 'bad-backup.db');
    writeFileSync(badPath, 'not a sqlite database');
    assert.throws(() => validateBackupDatabase(badPath), /备份文件无效/);
    assert.throws(() => restoreBackup(runtime, 'bad-backup.db'), /备份文件无效/);
    assert.throws(() => restoreBackup(runtime, '../evil.db'), /备份文件名不合法/);
    assert.throws(() => restoreBackup(runtime, 'missing.db'), /备份快照不存在/);
  } finally {
    center?.close();
    events?.closeAll();
    handle?.close();
    ctx.cleanup();
  }
});

test('backups：保留策略只保留最新 N 份', async () => {
  const ctx = createTestDatabase('mistakebook-retention-');
  try {
    const { db, dataDir } = ctx;
    const backupsDir = path.join(dataDir, 'backups');
    const created: string[] = [];
    for (let index = 0; index < 4; index += 1) {
      created.push(createBackup(db, backupsDir, 2).filename);
      await sleep(15);
    }
    const listed = listBackups(backupsDir);
    assert.equal(listed.length, 2);
    assert.deepEqual(new Set(listed.map((item) => item.filename)), new Set(created.slice(-2)));

    const b5 = createBackup(db, backupsDir, 3);
    await sleep(15);
    const b6 = createBackup(db, backupsDir, 3);
    const latest = listBackups(backupsDir);
    assert.equal(latest.length, 3);
    assert.equal(latest[0]?.filename, b6.filename);
    assert.ok(latest.some((item) => item.filename === b5.filename));
  } finally {
    ctx.cleanup();
  }
});
