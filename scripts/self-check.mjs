import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const QUESTION_MD = '自检题：匀变速直线运动 v = v_0 + a t，求 t 秒末速度';
const SIDECARS = ['mistakes.db-wal', 'mistakes.db-shm', 'mistakes.db-journal'];

function usage() {
  console.log(`用法：npm run self-check -- [--exe <MistakeBook.exe 路径>] [--dir <模拟移动硬盘根目录>]

默认：
  --exe  build/MistakeBook.exe
  --dir  build/portable-test（会清空重建；自定义 --dir 时在其下创建唯一子目录，不删除已有内容）

自检流程：
  1. 仅复制 MistakeBook.exe 到 <dir>/DriveA/MistakeBook/，以无关 cwd 启动，验证单文件自包含；
  2. 验证 data/config.json、data/mistakes.db、data/backups/、skills/mistake-book/SKILL.md 自动生成/释放；
  3. 验证 SEA 内嵌前端（index.html、JS/CSS、KaTeX 字体、SPA 回退）与 REST（建题、热备份、info/clients）；
  4. 验证 MCP Streamable HTTP（Bearer 鉴权 + 现代无状态 tools/call）；
  5. POST /api/shutdown 优雅退出（退出码 0、端口释放、无 -wal/-shm/-journal、DB 完整性校验）；
  6. 将 DriveA 整体重命名为 DriveB（模拟换盘符/目录），再次启动验证令牌、数据、备份、前端完整保留。`);
}

function parseArgs(argv) {
  const options = { exe: null, dir: null, help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--help' || arg === '-h') {
      options.help = true;
    } else if (arg === '--exe') {
      options.exe = argv[index + 1] ?? null;
      index += 1;
    } else if (arg === '--dir') {
      options.dir = argv[index + 1] ?? null;
      index += 1;
    } else if (arg === '--') {
      // npm run self-check -- ... 透传分隔符
      continue;
    } else {
      throw new Error(`未知参数：${arg}（使用 --help 查看用法）`);
    }
  }
  return options;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = address && typeof address === 'object' ? address.port : 0;
      server.close(() => {
        if (port > 0) resolve(port);
        else reject(new Error('未能分配空闲端口'));
      });
    });
  });
}

function spawnExecutable(exePath, cwd, port, logs) {
  const env = { ...process.env };
  for (const key of [
    'MISTAKEBOOK_MCP_TOKEN',
    'MISTAKEBOOK_PORT',
    'MISTAKEBOOK_HOST',
    'MISTAKEBOOK_AUTO_OPEN_BROWSER',
    'MISTAKEBOOK_BACKUP_RETENTION',
    'NODE_OPTIONS',
  ]) {
    delete env[key];
  }
  env.MISTAKEBOOK_PORT = String(port);
  env.MISTAKEBOOK_HOST = '127.0.0.1';
  env.MISTAKEBOOK_AUTO_OPEN_BROWSER = 'false';

  const child = spawn(exePath, [], {
    cwd,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  child.stdout.on('data', (chunk) => logs.push(chunk.toString('utf8')));
  child.stderr.on('data', (chunk) => logs.push(chunk.toString('utf8')));
  return child;
}

async function waitForHealth(baseUrl, child, logs, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(
        `进程提前退出（exitCode=${child.exitCode}）\n--- 进程日志 ---\n${logs.join('')}`,
      );
    }
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      if (response.ok) {
        const payload = await response.json();
        if (payload.ok === true) return payload;
      }
    } catch {
      // 服务尚未就绪，继续重试
    }
    await sleep(200);
  }
  throw new Error(`等待 /api/health 超时（${timeoutMs}ms）\n--- 进程日志 ---\n${logs.join('')}`);
}

function waitForExit(child, timeoutMs = 12000) {
  return new Promise((resolve, reject) => {
    if (child.exitCode !== null) {
      resolve({ code: child.exitCode, signal: child.signalCode });
      return;
    }
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // 忽略
      }
      reject(new Error(`进程未在 ${timeoutMs}ms 内退出，已强制终止`));
    }, timeoutMs);
    child.once('exit', (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal });
    });
  });
}

async function shutdownAndWait(baseUrl, child) {
  const response = await fetch(`${baseUrl}/api/shutdown`, { method: 'POST' });
  assert.equal(response.status, 200, 'POST /api/shutdown 应返回 200');
  const payload = await response.json();
  assert.equal(payload.ok, true);
  const exit = await waitForExit(child);
  assert.equal(exit.code, 0, `期望退出码 0，实际 ${exit.code ?? 'null'}`);

  let stillListening = false;
  try {
    const health = await fetch(`${baseUrl}/api/health`);
    stillListening = health.ok;
  } catch {
    stillListening = false;
  }
  assert.equal(stillListening, false, '退出后端口仍在响应');
}

async function fetchJson(url, init) {
  const response = await fetch(url, init);
  assert.equal(response.status, 200, `${init?.method ?? 'GET'} ${url} 返回 ${response.status}`);
  return response.json();
}

async function callMcpTool(baseUrl, token, name, args) {
  const response = await fetch(`${baseUrl}/mcp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      'MCP-Protocol-Version': '2026-07-28',
      'Mcp-Method': 'tools/call',
      'Mcp-Name': name,
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 'self-check-1',
      method: 'tools/call',
      params: {
        name,
        arguments: args,
        _meta: {
          'io.modelcontextprotocol/protocolVersion': '2026-07-28',
          'io.modelcontextprotocol/clientCapabilities': {},
        },
      },
    }),
  });
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`MCP 响应不是 JSON（HTTP ${response.status}）：${text.slice(0, 200)}`);
  }
  return { status: response.status, json };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    usage();
    return;
  }

  const exeSource = path.resolve(ROOT, options.exe ?? path.join('build', 'MistakeBook.exe'));
  if (!existsSync(exeSource)) {
    throw new Error(`未找到 ${exeSource}。请先执行 npm run build:exe 生成 build/MistakeBook.exe。`);
  }

  const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 17);
  const baseDir = options.dir
    ? path.join(path.resolve(options.dir), `mistakebook-self-check-${stamp}`)
    : path.join(ROOT, 'build', 'portable-test');
  if (!options.dir) rmSync(baseDir, { recursive: true, force: true });
  mkdirSync(baseDir, { recursive: true });

  const driveA = path.join(baseDir, 'DriveA');
  const appDirA = path.join(driveA, 'MistakeBook');
  mkdirSync(appDirA, { recursive: true });
  const exeA = path.join(appDirA, 'MistakeBook.exe');
  copyFileSync(exeSource, exeA);
  const outsideCwd = path.join(baseDir, 'outside-cwd');
  mkdirSync(outsideCwd, { recursive: true });

  assert.deepEqual(readdirSync(appDirA), ['MistakeBook.exe'], '首次运行目录应只包含 MistakeBook.exe');
  const exeSizeMb = (statSync(exeA).size / 1024 / 1024).toFixed(1);

  console.log(`[self-check] 单文件 exe：${exeSource}（${exeSizeMb} MB）`);
  console.log(`[self-check] 模拟移动硬盘目录：${appDirA}（仅复制 exe，无 web/dist、无 node_modules）`);
  console.log('');

  const logs = { A: [], B: [] };
  let currentChild = null;
  let passed = 0;
  const step = (label) => {
    passed += 1;
    console.log(`  ✔ [${String(passed).padStart(2, '0')}] ${label}`);
  };

  try {
    // ── 第一次运行（DriveA） ─────────────────────────────────────────────
    const portA = await getFreePort();
    const baseUrlA = `http://127.0.0.1:${portA}`;
    currentChild = spawnExecutable(exeA, outsideCwd, portA, logs.A);
    const health = await waitForHealth(baseUrlA, currentChild, logs.A);
    assert.equal(health.name, 'MistakeBook');
    step(`独立启动成功（无关 cwd=${path.relative(baseDir, outsideCwd)}，动态端口 ${portA}，无需预装 Node.js）`);

    const info = await fetchJson(`${baseUrlA}/api/info`);
    assert.equal(path.resolve(info.data_dir), path.resolve(appDirA, 'data'));
    assert.equal(path.resolve(info.db_path), path.resolve(appDirA, 'data', 'mistakes.db'));
    assert.equal(path.resolve(info.backups_dir), path.resolve(appDirA, 'data', 'backups'));
    assert.equal(info.port, portA);
    assert.equal(info.mcp_endpoint, `${baseUrlA}/mcp`);
    assert.equal('mcpToken' in info, false);
    step('/api/info：data_dir/db_path/backups_dir 均位于 exe 同目录（path.dirname(process.execPath)），令牌未泄露');

    assert.ok(existsSync(path.join(appDirA, 'data', 'config.json')));
    assert.ok(existsSync(path.join(appDirA, 'data', 'mistakes.db')));
    assert.ok(existsSync(path.join(appDirA, 'data', 'backups')));
    const configPath = path.join(appDirA, 'data', 'config.json');
    const config = JSON.parse(readFileSync(configPath, 'utf8'));
    assert.equal(typeof config.mcpToken, 'string');
    assert.ok(config.mcpToken.length >= 40, '自动生成的 mcpToken 长度异常');
    assert.equal(config.port, 3210);
    assert.equal(config.host, '127.0.0.1');
    assert.equal(config.backupRetention, 20);
    assert.equal(config.autoOpenBrowser, true);
    step('首次启动自动创建 data/config.json（默认端口/保留数/布尔值 + 43 位随机 mcpToken）、data/mistakes.db 与 data/backups/');

    const skillTarget = path.join(appDirA, 'skills', 'mistake-book', 'SKILL.md');
    assert.ok(existsSync(skillTarget), '未释放 skills/mistake-book/SKILL.md');
    const repoSkill = readFileSync(path.join(ROOT, 'skills', 'mistake-book', 'SKILL.md'), 'utf8');
    assert.equal(readFileSync(skillTarget, 'utf8'), repoSkill);
    step('启动时自动从 SEA 内嵌资源释放 skills/mistake-book/SKILL.md（与仓库内容完全一致）');

    assert.deepEqual(readdirSync(outsideCwd), [], '无关 cwd 中不应生成任何文件');
    step('无关工作目录 cwd 保持为空：数据/技能目录不依赖 process.cwd()');

    const indexResponse = await fetch(`${baseUrlA}/`);
    assert.equal(indexResponse.status, 200);
    assert.match(indexResponse.headers.get('content-type') ?? '', /text\/html/);
    const indexHtml = await indexResponse.text();
    assert.match(indexHtml, /<title>MistakeBook/);
    assert.match(indexHtml, /id="app"/);
    const assetPaths = [
      ...new Set(
        [...indexHtml.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((match) => match[1]),
      ),
    ];
    assert.ok(assetPaths.length >= 2, 'index.html 中未解析到入口 JS/CSS');
    for (const assetPath of assetPaths) {
      const assetResponse = await fetch(`${baseUrlA}${assetPath}`);
      assert.equal(assetResponse.status, 200, `静态资源 ${assetPath} 返回 ${assetResponse.status}`);
      const bytes = await assetResponse.arrayBuffer();
      assert.ok(bytes.byteLength > 0, `静态资源 ${assetPath} 为空`);
    }
    const cssPath = assetPaths.find((item) => item.endsWith('.css'));
    assert.ok(cssPath, 'index.html 中未解析到 CSS');
    const cssText = await (await fetch(`${baseUrlA}${cssPath}`)).text();
    const fontMatch = cssText.match(/url\((\/assets\/[^)]+\.woff2)\)/);
    let fontNote = '';
    if (fontMatch) {
      const fontResponse = await fetch(`${baseUrlA}${fontMatch[1]}`);
      assert.equal(fontResponse.status, 200, `字体 ${fontMatch[1]} 返回 ${fontResponse.status}`);
      assert.ok((await fontResponse.arrayBuffer()).byteLength > 0);
      fontNote = ' + KaTeX woff2 字体';
    }
    const spaResponse = await fetch(`${baseUrlA}/practice`);
    assert.equal(spaResponse.status, 200);
    assert.match(await spaResponse.text(), /id="app"/);
    const mcpPageResponse = await fetch(`${baseUrlA}/mcp-manage`);
    assert.equal(mcpPageResponse.status, 200);
    assert.match(await mcpPageResponse.text(), /id="app"/);
    const skillResponse = await fetch(`${baseUrlA}/api/skill`);
    assert.equal(skillResponse.status, 200);
    assert.match(skillResponse.headers.get('content-type') ?? '', /text\/markdown/);
    const skillBody = await skillResponse.text();
    assert.ok(skillBody.length > 1000 && skillBody.includes('mistake-book'), '/api/skill 未返回技能原文');
    const mdSkillResponse = await fetch(`${baseUrlA}/api/md-import/skill`);
    assert.equal(mdSkillResponse.status, 200);
    const mdSkill = await mdSkillResponse.json();
    assert.equal(mdSkill.filename, 'mistakebook-md-import-skill.md');
    assert.ok(
      typeof mdSkill.content === 'string' &&
        mdSkill.content.includes('## 基本信息') &&
        mdSkill.content.includes('create：') &&
        mdSkill.content.includes('函数的概念与性质'),
      '/api/md-import/skill 未返回动态 MD 导入 Skill',
    );
    step(
      `SEA 内嵌前端可访问：index.html + ${assetPaths.length} 个入口资源${fontNote} + SPA 回退 /practice 与 MCP 管理页 /mcp-manage + /api/skill + /api/md-import/skill（固定枚举 + 当前分类 + create 规则）`,
    );

    const createResponse = await fetch(`${baseUrlA}/api/questions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        subject: '物理',
        question_type: '单选题',
        content_md: QUESTION_MD,
        error_type: '意外',
      }),
    });
    assert.equal(createResponse.status, 201);
    const createdQuestion = await createResponse.json();
    assert.ok(createdQuestion.id);
    step(`REST 写入错题成功（id=${createdQuestion.id.slice(0, 8)}…），SQLite 数据写入 exe 同目录 data/`);

    const backupResponse = await fetch(`${baseUrlA}/api/backups`, { method: 'POST' });
    assert.equal(backupResponse.status, 201);
    const backupInfo = await backupResponse.json();
    assert.ok(backupInfo.filename);
    const backupFile = path.join(appDirA, 'data', 'backups', backupInfo.filename);
    assert.ok(existsSync(backupFile), '热备份文件未生成');
    assert.equal(statSync(backupFile).size, backupInfo.size_bytes);
    step(`一键热备份（VACUUM INTO）成功：data/backups/${backupInfo.filename}（${backupInfo.size_bytes} bytes）`);

    const clients = await fetchJson(`${baseUrlA}/api/mcp/clients`);
    assert.equal(clients.token, config.mcpToken);
    assert.equal(clients.endpoint, `${baseUrlA}/mcp`);
    assert.equal(clients.mcp_manage_url, `${baseUrlA}/mcp-manage`);
    assert.equal(clients.skill_url, `${baseUrlA}/api/skill`);
    assert.ok(clients.vscode_portable.mcpServers['mistake-book'].url.endsWith('/mcp'));
    for (const target of ['generic', 'vscode', 'commandcode', 'opencode']) {
      const prompt = clients.setup_prompts?.[target];
      assert.equal(typeof prompt, 'string', `缺少 ${target} Setup Prompt`);
      assert.ok(prompt.includes(`${baseUrlA}/mcp`), `${target} Setup Prompt 缺少 MCP 端点`);
      assert.ok(prompt.includes(config.mcpToken), `${target} Setup Prompt 缺少 mcpToken`);
      assert.ok(prompt.includes(`${baseUrlA}/api/skill`), `${target} Setup Prompt 缺少技能地址`);
    }

    const mcp = await callMcpTool(baseUrlA, config.mcpToken, 'search_questions', { q: '自检题' });
    assert.equal(mcp.status, 200, `MCP HTTP ${mcp.status}`);
    assert.equal(mcp.json.error, undefined, `MCP 返回错误：${JSON.stringify(mcp.json.error ?? {})}`);
    assert.ok(mcp.json.result, 'MCP 响应缺少 result');
    assert.notEqual(mcp.json.result.isError, true, 'MCP 工具返回 isError=true');
    assert.ok(
      JSON.stringify(mcp.json.result).includes('自检题'),
      'MCP search_questions 结果未包含刚创建的错题',
    );
    step(
      'MCP Streamable HTTP（2026-07-28 无状态协议 + Bearer 鉴权）tools/call search_questions 返回新错题；/api/mcp/clients 含真实端点与 4 份 Setup Prompt（端点/token/技能地址）',
    );

    await shutdownAndWait(baseUrlA, currentChild);
    currentChild = null;
    step('POST /api/shutdown 优雅退出：退出码 0，HTTP 端口释放');

    const dataDirA = path.join(appDirA, 'data');
    for (const sidecar of SIDECARS) {
      assert.equal(existsSync(path.join(dataDirA, sidecar)), false, `退出后不应存在 ${sidecar}`);
    }
    const dbA = new DatabaseSync(path.join(dataDirA, 'mistakes.db'), { readOnly: true });
    try {
      const majors = dbA.prepare('SELECT COUNT(*) AS count FROM major_categories').get();
      assert.equal(Number(majors.count), 105, `锁定大类应为 105，实际 ${majors.count}`);
      const row = dbA.prepare('SELECT id, content_md FROM questions WHERE id = ?').get(createdQuestion.id);
      assert.equal(row?.id, createdQuestion.id);
      const journal = dbA.prepare('PRAGMA journal_mode').get();
      assert.equal(String(journal.journal_mode).toLowerCase(), 'delete');
      const integrity = dbA.prepare('PRAGMA integrity_check').get();
      assert.equal(integrity.integrity_check, 'ok');
    } finally {
      dbA.close();
    }
    assert.deepEqual(readdirSync(outsideCwd), []);
    step('退出后数据库完整：105 个锁定大类种子 + 自检题、journal_mode=delete、integrity_check=ok、无 -wal/-shm/-journal');

    // ── 模拟移动硬盘换盘符：DriveA → DriveB ──────────────────────────────
    const driveB = path.join(baseDir, 'DriveB');
    renameSync(driveA, driveB);
    const appDirB = path.join(driveB, 'MistakeBook');
    const exeB = path.join(appDirB, 'MistakeBook.exe');
    assert.ok(existsSync(exeB), '搬迁后 MistakeBook.exe 缺失');

    const portB = await getFreePort();
    const baseUrlB = `http://127.0.0.1:${portB}`;
    currentChild = spawnExecutable(exeB, outsideCwd, portB, logs.B);
    await waitForHealth(baseUrlB, currentChild, logs.B);
    step(`目录整体搬迁（DriveA → DriveB）后再次启动成功（端口 ${portB}）`);

    const infoB = await fetchJson(`${baseUrlB}/api/info`);
    assert.equal(path.resolve(infoB.data_dir), path.resolve(appDirB, 'data'));
    const configB = JSON.parse(readFileSync(path.join(appDirB, 'data', 'config.json'), 'utf8'));
    assert.equal(configB.mcpToken, config.mcpToken, '搬迁后 mcpToken 被重置');
    const clientsB = await fetchJson(`${baseUrlB}/api/mcp/clients`);
    assert.equal(clientsB.token, config.mcpToken);
    step('搬迁后 data_dir 随 exe 新路径更新；mcpToken 与 config.json 原样保留');

    const questionResponse = await fetch(`${baseUrlB}/api/questions/${createdQuestion.id}`);
    assert.equal(questionResponse.status, 200);
    const questionB = await questionResponse.json();
    assert.equal(questionB.id, createdQuestion.id);
    assert.equal(questionB.content_md, QUESTION_MD);
    step('搬迁后历史错题完整保留（REST 读取内容一致）');

    const backupsB = await fetchJson(`${baseUrlB}/api/backups`);
    assert.ok(
      backupsB.backups.some((item) => item.filename === backupInfo.filename),
      '搬迁后热备份列表缺少之前的快照',
    );
    const downloadB = await fetch(`${baseUrlB}/api/backups/${encodeURIComponent(backupInfo.filename)}/download`);
    assert.equal(downloadB.status, 200);
    assert.equal((await downloadB.arrayBuffer()).byteLength, backupInfo.size_bytes);
    step('搬迁后热备份快照仍可列出并下载（字节数校验一致）');

    const indexB = await fetch(`${baseUrlB}/`);
    assert.equal(indexB.status, 200);
    assert.match(await indexB.text(), /id="app"/);
    step('搬迁后 SEA 内嵌前端静态资源仍可正常访问');

    await shutdownAndWait(baseUrlB, currentChild);
    currentChild = null;
    for (const sidecar of SIDECARS) {
      assert.equal(existsSync(path.join(appDirB, 'data', sidecar)), false, `退出后不应存在 ${sidecar}`);
    }
    const dbB = new DatabaseSync(path.join(appDirB, 'data', 'mistakes.db'), { readOnly: true });
    try {
      const row = dbB.prepare('SELECT COUNT(*) AS count FROM questions WHERE id = ?').get(createdQuestion.id);
      assert.equal(Number(row.count), 1);
    } finally {
      dbB.close();
    }
    assert.deepEqual(readdirSync(outsideCwd), []);
    step('第二次优雅退出正常：数据库记录持久化、无日志遗留、cwd 仍保持为空');

    console.log('');
    console.log(`[self-check] 全部通过：${passed} 项检查。`);
    console.log(`[self-check] 模拟移动硬盘目录（已保留供检查，位于 gitignore 的 build/ 下）：${baseDir}`);
    console.log(`[self-check] 当前便携目录（原 DriveA 已重命名为 DriveB）：${appDirB}`);
  } catch (error) {
    if (currentChild && currentChild.exitCode === null) {
      try {
        currentChild.kill();
      } catch {
        // 忽略
      }
    }
    console.error('');
    console.error(`[self-check] 失败：${error instanceof Error ? error.message : String(error)}`);
    for (const [label, entries] of Object.entries(logs)) {
      if (entries.length > 0) {
        console.error(`--- 进程运行 ${label} 日志 ---`);
        console.error(entries.join(''));
      }
    }
    process.exitCode = 1;
  } finally {
    if (currentChild && currentChild.exitCode === null) {
      try {
        currentChild.kill();
      } catch {
        // 忽略
      }
    }
  }
}

main().catch((error) => {
  console.error(`[self-check] 初始化失败：${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
