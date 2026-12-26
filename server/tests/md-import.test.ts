import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildMdImportApplyPayload,
  parseQuestionImportMarkdown,
} from '../../shared/md-import.ts';
import { ERROR_TYPES, QUESTION_TYPES, SUBJECTS } from '../../shared/constants.ts';
import { listKnowledgeTags } from '../src/services/knowledge-tags.ts';
import { buildMdImportSkill, MD_IMPORT_SKILL_FILENAME } from '../src/md-import-skill.ts';
import { createTestDatabase } from './helpers.ts';

const STANDARD_MARKDOWN = `# 错题导入

## 基本信息
- **科目**：数学
- 题型：解答题
- 错因：卡在某个关键步骤上
- 来源：2026 年模拟卷
- 错因备注：分类讨论时漏掉参数小于 0 的情况

## 题干
已知函数 $f(x)=x^2-2ax+1$，求其在区间 $[0,2]$ 上的最小值 $g(a)$。
\`\`\`svg
<svg viewBox="0 0 200 120" xmlns="http://www.w3.org/2000/svg"><circle cx="100" cy="60" r="40" /></svg>
\`\`\`

## 关键思路
先确定对称轴 $x=a$，再按对称轴与区间的位置关系分类讨论。
\`\`\`svg
<svg viewBox="0 0 200 40"><line x1="0" y1="20" x2="200" y2="20" /></svg>
\`\`\`

## 标准答案
当 $a<0$ 时……；当 $0\\le a\\le 2$ 时，$g(a)=1-a^2$；当 $a>2$ 时，$g(a)=5-4a$。

### 小结
保留章节内的三级标题与代码块：
\`\`\`python
print("keep me")
\`\`\`

## 知识点
- 数学 > 函数的概念与性质 > 单调性
- 数学 > 函数的概念与性质 > create：函数的凹凸性（细类名称）
- 数学 / 一元二次函数、方程和不等式 / 一元二次不等式恒成立/有解
- 数学 > 函数的概念与性质 > create：函数的凹凸性
`;

test('MD 导入解析：标准模板、SVG 提取、斜杠细类、create 请求与去重', () => {
  const t = createTestDatabase('mistakebook-md-import-');
  try {
    const listing = listKnowledgeTags(t.db);
    const result = parseQuestionImportMarkdown(STANDARD_MARKDOWN, listing);

    assert.equal(result.ok, true, `errors: ${result.errors.join('; ')}`);
    assert.equal(result.subject, '数学');
    assert.equal(result.question_type, '解答题');
    assert.equal(result.error_type, '卡在某个关键步骤上');
    assert.equal(result.source, '2026 年模拟卷');
    assert.equal(result.error_note, '分类讨论时漏掉参数小于 0 的情况');
    assert.equal(result.errors.length, 0);

    // SVG 被从 Markdown 中抽离
    assert.ok(!result.content_md.includes('<svg'));
    assert.ok(result.content_md.includes('$f(x)=x^2-2ax+1$'));
    assert.match(result.content_svg, /<svg viewBox="0 0 200 120"/);
    assert.match(result.key_idea_svg, /<line x1="0" y1="20"/);
    assert.equal(result.standard_answer_svg, '');
    assert.match(result.standard_answer_md, /### 小结/);
    assert.match(result.standard_answer_md, /```python\nprint\("keep me"\)\n```/);

    // 已有细类匹配（含细类名内的 /）
    assert.equal(result.matched_tags.length, 2);
    const names = result.matched_tags.map((tag) => `${tag.major_name}/${tag.minor_name}`);
    assert.ok(names.includes('函数的概念与性质/单调性'));
    assert.ok(names.includes('一元二次函数、方程和不等式/一元二次不等式恒成立/有解'));

    // create：请求（带「（细类名称）」注释会被规范化；重复行被去重）
    assert.equal(result.create_requests.length, 1);
    const create = result.create_requests[0]!;
    assert.equal(create.explicit_create, true);
    assert.equal(create.subject, '数学');
    assert.equal(create.major_name, '函数的概念与性质');
    assert.equal(create.name, '函数的凹凸性');

    // 填入表单 payload：已匹配 minor_ids + 用户确认创建的 minor id
    const payload = buildMdImportApplyPayload(result, [987654]);
    assert.equal(payload.subject, '数学');
    assert.equal(payload.question_type, '解答题');
    assert.equal(payload.error_type, '卡在某个关键步骤上');
    assert.equal(payload.content_svg, result.content_svg);
    assert.equal(payload.minor_ids.length, 3);
    assert.ok(payload.minor_ids.includes(987654));
    assert.ok(payload.minor_ids.includes(result.matched_tags[0]!.minor_id));
    assert.equal('mastery_score' in payload, false);
  } finally {
    t.cleanup();
  }
});

test('MD 导入解析：外层 ```markdown 围栏、frontmatter、非法错因提示、未写 create 的未知细类与跨科标签忽略', () => {
  const t = createTestDatabase('mistakebook-md-import-');
  try {
    const listing = listKnowledgeTags(t.db);
    const content = [
      '```markdown',
      '---',
      'subject: 语文',
      'question_type: 文言文阅读理解',
      'error_type: 粗心大意',
      'source: 2025 年真题',
      '---',
      '## 基本信息',
      '- 错因：粗心大意',
      '## 题干',
      '把下面的文言句子翻译成现代汉语。',
      '## 关键思路',
      '抓住关键词与句式。',
      '## 标准答案',
      '译文略。',
      '## 知识点',
      '- 语文 > 文言文阅读 > 实词/通假/古今异义',
      '- 语文 > 文言文阅读 > 陌生细类名称',
      '- 数学 > 函数的概念与性质 > 单调性',
      '```',
    ].join('\n');
    const result = parseQuestionImportMarkdown(content, listing);
    assert.equal(result.ok, true, `errors: ${result.errors.join('; ')}`);
    assert.equal(result.subject, '语文');
    assert.equal(result.question_type, '文言文阅读理解');
    assert.equal(result.error_type, null);
    assert.equal(result.source, '2025 年真题');
    assert.ok(result.warnings.some((message) => message.includes('粗心大意') && message.includes('固定枚举')));

    // 含 / 的细类名完整匹配
    assert.equal(result.matched_tags.length, 1);
    assert.equal(result.matched_tags[0]!.minor_name, '实词/通假/古今异义');

    // 未知细类且未写 create：仍作为 explicit_create=false 的请求提示用户
    assert.equal(result.create_requests.length, 1);
    assert.equal(result.create_requests[0]!.explicit_create, false);
    assert.equal(result.create_requests[0]!.name, '陌生细类名称');

    // 跨科标签被忽略并提示
    assert.ok(
      result.warnings.some((message) => message.includes('数学') && message.includes('不一致')),
    );
  } finally {
    t.cleanup();
  }
});

test('MD 导入解析：科目/题型/错因/章节校验与错误阻断', () => {
  const t = createTestDatabase('mistakebook-md-import-');
  try {
    const listing = listKnowledgeTags(t.db);

    const empty = parseQuestionImportMarkdown('   \n  ', listing);
    assert.equal(empty.ok, false);
    assert.ok(empty.errors.length > 0);

    const noSection = parseQuestionImportMarkdown('只是一段普通文字，没有标准章节。', listing);
    assert.equal(noSection.ok, false);
    assert.ok(noSection.errors[0]!.includes('未识别到标准章节'));

    const invalid = parseQuestionImportMarkdown(
      [
        '## 基本信息',
        '- 科目：地理',
        '- 题型：单选题',
        '- 错因：粗心大意',
        '## 题干',
      ].join('\n'),
      listing,
    );
    assert.equal(invalid.ok, false);
    assert.ok(invalid.errors.some((message) => message.includes('科目「地理」') && message.includes('固定枚举')));
    assert.ok(invalid.warnings.some((message) => message.includes('粗心大意')));
    assert.equal(invalid.subject, null);
    assert.equal(invalid.question_type, '');

    const mismatch = parseQuestionImportMarkdown(
      [
        '## 基本信息',
        '- 科目：数学',
        '- 题型：文言文阅读理解',
        '## 题干',
        '题干内容',
      ].join('\n'),
      listing,
    );
    assert.equal(mismatch.ok, false);
    assert.ok(mismatch.errors.some((message) => message.includes('不匹配') && message.includes('数学 可选')));

    const noStemContent = parseQuestionImportMarkdown(
      [
        '## 基本信息',
        '- 科目：化学',
        '- 题型：单选题',
        '- 错因：未归类',
        '## 题干',
        '   ',
      ].join('\n'),
      listing,
    );
    assert.equal(noStemContent.ok, false);
    assert.ok(noStemContent.errors.some((message) => message.includes('题干内容为空')));
    assert.equal(noStemContent.error_type, null);

    // create 名称过长（>80）被忽略并提示
    const longName = '长'.repeat(81);
    const tooLong = parseQuestionImportMarkdown(
      [
        '## 基本信息',
        '- 科目：数学',
        '- 题型：单选题',
        '## 题干',
        '题干',
        '## 知识点',
        `- 数学 > 函数的概念与性质 > create：${longName}`,
      ].join('\n'),
      listing,
    );
    assert.equal(tooLong.ok, true, `errors: ${tooLong.errors.join('; ')}`);
    assert.equal(tooLong.create_requests.length, 0);
    assert.equal(tooLong.ignored_tag_lines.length, 1);
    assert.ok(tooLong.warnings.some((message) => message.includes('80') && message.includes('已忽略')));
  } finally {
    t.cleanup();
  }
});

test('MD 导入 Skill：固定枚举、全部 105 大类与当前细类、模板与 create 规则', () => {
  const t = createTestDatabase('mistakebook-md-skill-');
  try {
    const skill = buildMdImportSkill(t.db);
    assert.equal(skill.filename, MD_IMPORT_SKILL_FILENAME);
    const content = skill.content;
    assert.ok(content.length > 6000);

    // 固定枚举：科目 / 题型 / 错因
    for (const subject of SUBJECTS) {
      assert.ok(content.includes(`| ${subject} |`), `Skill 缺少科目：${subject}`);
      for (const type of QUESTION_TYPES[subject]) {
        assert.ok(content.includes(type), `Skill 缺少题型：${type}`);
      }
    }
    for (const errorType of ERROR_TYPES) {
      assert.ok(content.includes(`- ${errorType}`), `Skill 缺少错因：${errorType}`);
    }

    // 当前知识点体系：全部大类与细类原文均写入 Skill
    const listing = listKnowledgeTags(t.db);
    let majorCount = 0;
    let minorCount = 0;
    for (const { subject, majors } of listing.subjects) {
      assert.ok(content.includes(`### ${subject}`), `Skill 缺少科目分节：${subject}`);
      for (const major of majors) {
        majorCount += 1;
        assert.ok(content.includes(`**${major.name}**`), `Skill 缺少大类：${major.name}`);
        for (const minor of major.minors) {
          minorCount += 1;
          assert.ok(content.includes(minor.name), `Skill 缺少细类：${minor.name}`);
        }
      }
    }
    assert.equal(majorCount, 105);
    assert.ok(minorCount >= 346);

    // 模板 / rules / create 写法
    assert.ok(content.includes('## 基本信息'));
    assert.ok(content.includes('## 题干'));
    assert.ok(content.includes('## 关键思路'));
    assert.ok(content.includes('## 标准答案'));
    assert.ok(content.includes('## 知识点'));
    assert.ok(content.includes('create：'));
    assert.ok(content.includes('科目 > 大类 > 细类'));
    assert.ok(content.includes('\\ce{...}'));
    assert.ok(content.includes('不要解释'));
    assert.ok(content.includes('## 五、格式细则'));
  } finally {
    t.cleanup();
  }
});
