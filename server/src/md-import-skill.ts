import { ERROR_TYPES, QUESTION_TYPES, SUBJECTS } from '../../shared/constants.ts';
import { listKnowledgeTags } from './services/knowledge-tags.ts';
import type { Db } from './db/sqlite.ts';

export interface MdImportSkillBundle {
  filename: string;
  content: string;
}

export const MD_IMPORT_SKILL_FILENAME = 'mistakebook-md-import-skill.md';

function buildFixedEnumSection(): string[] {
  const lines: string[] = [];
  lines.push('| 科目 | 允许的题型（必须原样选择，不可自造或跨科） |');
  lines.push('| --- | --- |');
  for (const subject of SUBJECTS) {
    lines.push(`| ${subject} | ${QUESTION_TYPES[subject].join(' / ')} |`);
  }
  return lines;
}

function buildTaxonomySection(db: Db): string[] {
  const listing = listKnowledgeTags(db);
  const lines: string[] = [];
  for (const { subject, majors } of listing.subjects) {
    lines.push(`### ${subject}`, '');
    for (const major of majors) {
      const label = major.book_label ? `（${major.book_label}）` : '';
      const minorText = major.minors.map((minor) => minor.name).join('；');
      lines.push(`- **${major.name}**${label}：${minorText || '（暂无可选细类；如确需新增请用 create： 写法）'}`);
    }
    lines.push('');
  }
  return lines;
}

/**
 * 生成「从 Markdown 模板导入错题」对话框专用 Skill。
 * 固定枚举（科目 / 题型 / 错因）与当前数据库中的锁定大类 / 细类全部写入，供网页版 AI 按规范生成错题 MD。
 */
export function buildMdImportSkill(db: Db): MdImportSkillBundle {
  const lines: string[] = [];

  lines.push(
    '# MistakeBook 错题 Markdown 导入 Skill（网页版 AI 专用）',
    '',
    '> 适用场景：网页版 AI 无法加载 MistakeBook MCP 时，用本 Skill 让 AI 按固定格式生成错题 Markdown；用户会把你的输出整段粘贴到 MistakeBook「录入 / 编辑错题 → 从 MD 模板导入」对话框中，由 MistakeBook 解析并填入表单。',
    '>',
    '> 输出铁律：一次只输出 **1 道错题**；**只输出 Markdown 本体**（直接从 `## 基本信息` 开始），不要解释、不要客套、不要用 ``` 代码围栏包裹整份输出。',
    '',
    '## 一、不可自定义的固定枚举（必须逐字使用，禁止自造）',
    '',
    '### 1. 科目与题型（科目与题型必须来自同一行）',
    '',
    ...buildFixedEnumSection(),
    '',
    '### 2. 错因（可选；若填写只能从以下 5 项中逐字选择；不确定请写「未归类」或省略该行）',
    '',
    ...ERROR_TYPES.map((item) => `- ${item}`),
    '',
    '### 3. 掌握度',
    '',
    '- 不需要输出掌握度；导入后默认/保留表单现有值，由用户在 MistakeBook 中手动调整。',
    '',
    '## 二、知识点规则（大类严格锁定、细类受控新增）',
    '',
    '- 每个知识点占一行，固定格式：`科目 > 大类 > 细类`（使用半角 `>` 分隔，行首写 `- `）。',
    '- 必须原样复制下方「当前知识点体系」里的科目、大类与已有细类名称；**所有大类均被锁定，禁止新增、删除、改名或自造大类**。',
    '- 优先匹配已有细类，**严禁自造同义词细类**（例如已有「基本不等式与配凑」时，禁止另写「基本不等式」「基本不等式求最值」）。',
    '- 只有在确认已有细类完全无法匹配时，才可写 `科目 > 大类 > create：细类名称`，例如：',
    '  `- 数学 > 函数的概念与性质 > create：函数的凹凸性`',
    '  - `create：` 后只写简洁的细类名称（不超过 80 字，不要括号注释或解释）；已有细类不得使用 `create：`。',
    '  - 导入时用户会被明确询问「创建该细类并选中」或「留空，手动选择」，因此不要编造细类来绕过限制。',
    '- 每道题写 1–3 个最相关的知识点，每行一个；不要输出无法在科目-大类-细类中定位的行。',
    '',
    '## 三、当前知识点体系（来自 MistakeBook 数据库，含用户自定义细类；必须原样引用）',
    '',
    ...buildTaxonomySection(db),
    '## 四、输出模板（严格按以下章节名与字段名）',
    '',
    '````markdown',
    '## 基本信息',
    '- 科目：数学',
    '- 题型：解答题',
    '- 错因：卡在某个关键步骤上',
    '- 来源：2026 年模拟卷',
    '- 错因备注：分类讨论时漏掉参数小于 0 的情况',
    '',
    '## 题干',
    '已知函数 $f(x)=x^2-2ax$，求……',
    '```svg',
    '<svg viewBox="0 0 400 240" xmlns="http://www.w3.org/2000/svg"><!-- 仅当题干需要矢量图形时写在本节内；无图形则删除本代码块 --></svg>',
    '```',
    '',
    '## 关键思路',
    '先判断……再使用……',
    '',
    '## 标准答案',
    '完整推导与结论……',
    '',
    '## 知识点',
    '- 数学 > 函数的概念与性质 > 单调性',
    '- 数学 > 函数的概念与性质 > 奇偶性',
    '````',
    '',
    '**新细类写法**（仅当上方已有细类全部无法匹配时，替换或新增一行；导入对话框会要求用户确认）：',
    '',
    '````markdown',
    '- 数学 > 函数的概念与性质 > create：函数的凹凸性',
    '````',
    '',
    '## 五、格式细则',
    '',
    '1. **五个标准章节**：`## 基本信息`、`## 题干`、`## 关键思路`、`## 标准答案`、`## 知识点`。章节名不可改名；章节内部如需要小标题请用 `###` 或更低级标题，**切勿再使用 `##`**（解析器以 `##` 切分章节）。',
    '2. **基本信息**：`- 科目：` 与 `- 题型：` 必填；`错因` 严格五选一或省略/未归类；`来源`、`错因备注` 可选（不确定就省略，禁止编造来源）。',
    '3. **题干 / 关键思路 / 标准答案**：使用 Markdown 正文；公式用 `$...$`（行内）与 `$$...$$`（块级）；化学方程式用 `$\\ce{...}$`（或 `$$\\ce{...}$$`），单位用 `\\pu{...}`；选择题请完整保留选项。',
    '4. **图形（SVG）**：数学 / 物理矢量图形优先生成规范 `<svg viewBox="...">` 源码，放在对应章节内并仅用 ```` ```svg ```` 代码块包裹（解析器会自动把它提取到「题干 SVG / 关键思路 SVG / 标准答案 SVG」字段并从 Markdown 中移除）。禁止 `<script>`、`foreignObject`、事件属性与外部链接。',
    '5. **图片**：导入不会上传图片，**不要写 Markdown 图片链接**；需要图形请改用内联 SVG。',
    '6. **整份输出不要外层代码围栏**：不要用 ```` ```markdown ```` 把整篇包起来（若客户端自动包裹，请确保从 `## 基本信息` 开始的正文完整可复制）；每份 Markdown 仅 1 题。',
    '7. **输出前自检**：① 科目-题型匹配表中组合；② 错因合法或省略；③ 知识点每行 `科目 > 大类 > 细类`，大类均在清单中、已有细类逐字一致；④ `create：` 仅用于确实不存在的细类且不写括号注释；⑤ 若写了 SVG 代码块，标签闭合且合法。',
    '',
    '## 六、完整示例（数学）',
    '',
    '````markdown',
    '## 基本信息',
    '- 科目：数学',
    '- 题型：解答题',
    '- 错因：卡在某个关键步骤上',
    '- 来源：2026 年模拟卷',
    '- 错因备注：分类讨论时漏掉参数小于 0 的情况',
    '',
    '## 题干',
    '已知函数 $f(x)=x^2-2ax+1$。求 $f(x)$ 在区间 $[0,2]$ 上的最小值 $g(a)$。',
    '',
    '## 关键思路',
    '二次函数对称轴为 $x=a$，讨论对称轴与区间 $[0,2]$ 的相对位置：分 $a<0$、$0\\le a\\le 2$、$a>2$ 三种情况。',
    '',
    '## 标准答案',
    '当 $a<0$ 时，$f(x)$ 在 $[0,2]$ 上单调递增，最小值为 $f(0)=1$；',
    '当 $0\\le a\\le 2$ 时，最小值为 $f(a)=1-a^2$；',
    '当 $a>2$ 时，$f(x)$ 在 $[0,2]$ 上单调递减，最小值为 $f(2)=5-4a$。',
    '综上，$g(a)=\\begin{cases}1,&a<0\\\\1-a^2,&0\\le a\\le 2\\\\5-4a,&a>2\\end{cases}$。',
    '',
    '## 知识点',
    '- 数学 > 函数的概念与性质 > 单调性',
    '- 数学 > 一元二次函数、方程和不等式 > 一元二次不等式恒成立/有解',
    '````',
    '',
  );

  return {
    filename: MD_IMPORT_SKILL_FILENAME,
    content: lines.join('\n'),
  };
}
