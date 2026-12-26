import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { createApp, type MistakeBookApp } from '../src/app.ts';
import { createQuestion } from '../src/services/questions.ts';
import { findMinorId, sleep, uploadTestAsset } from './helpers.ts';

const tempDirs: string[] = [];

after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

const TOKEN = 'test-token-123';

interface StartedApp {
  app: MistakeBookApp;
  baseUrl: string;
  port: number;
  token: string;
  getShutdownCalls: () => number;
}

async function startApp(): Promise<StartedApp> {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'mistakebook-http-'));
  tempDirs.push(dataDir);
  let shutdownCalls = 0;
  const app = createApp({
    dataDir,
    env: {
      MISTAKEBOOK_MCP_TOKEN: TOKEN,
      MISTAKEBOOK_AUTO_OPEN_BROWSER: 'false',
    },
    listenPort: 0,
    onShutdownRequested: () => {
      shutdownCalls += 1;
    },
  });
  const { port } = await app.listen();
  return {
    app,
    baseUrl: `http://127.0.0.1:${port}`,
    port,
    token: TOKEN,
    getShutdownCalls: () => shutdownCalls,
  };
}

async function postMcp(
  baseUrl: string,
  token: string,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<Response> {
  return fetch(`${baseUrl}/mcp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

const MODERN_META = {
  'io.modelcontextprotocol/protocolVersion': '2026-07-28',
  'io.modelcontextprotocol/clientCapabilities': {},
};

interface ModernToolResponse {
  status: number;
  json: {
    result?: {
      resultType?: string;
      content?: Array<{ type: string; text?: string; data?: string; mimeType?: string }>;
      structuredContent?: any;
      isError?: boolean;
      [key: string]: unknown;
    };
    error?: { code: number; message: string; data?: unknown };
  };
}

async function callToolModern(
  baseUrl: string,
  token: string,
  name: string,
  args: Record<string, unknown> = {},
  id: number | string = 1,
): Promise<ModernToolResponse> {
  const response = await postMcp(
    baseUrl,
    token,
    {
      jsonrpc: '2.0',
      id,
      method: 'tools/call',
      params: { name, arguments: args, _meta: MODERN_META },
    },
    {
      'MCP-Protocol-Version': '2026-07-28',
      'Mcp-Method': 'tools/call',
      'Mcp-Name': name,
    },
  );
  return { status: response.status, json: (await response.json()) as ModernToolResponse['json'] };
}

test('HTTP REST：health/info/mcp-clients、错题 CRUD、assets ETag 304、Host 防护与 shutdown', async () => {
  const s = await startApp();
  try {
    const health = (await fetch(`${s.baseUrl}/api/health`).then((r) => r.json())) as any;
    assert.equal(health.ok, true);
    assert.equal(health.name, 'MistakeBook');

    const info = (await fetch(`${s.baseUrl}/api/info`).then((r) => r.json())) as any;
    assert.equal(info.port, s.port);
    assert.equal(info.mcp_endpoint, `${s.baseUrl}/mcp`);
    assert.equal('mcpToken' in info, false);
    assert.ok(!JSON.stringify(info).includes(s.token));

    const clients = (await fetch(`${s.baseUrl}/api/mcp/clients`).then((r) => r.json())) as any;
    assert.equal(clients.token, s.token);
    assert.equal(clients.endpoint, `${s.baseUrl}/mcp`);
    assert.equal(clients.vscode_portable.mcpServers['mistake-book'].url, `${s.baseUrl}/mcp`);
    assert.equal(clients.vscode_editor_managed.servers['mistake-book'].type, 'http');
    assert.equal(clients.commandcode_config.mcpServers['mistake-book'].transport, 'http');
    assert.equal(clients.opencode_config.mcp.servers['mistake-book'].type, 'remote');
    assert.equal(clients.opencode_config.mcp.servers['mistake-book'].oauth, false);
    assert.ok(clients.commandcode_cli.includes(s.token));
    assert.equal(clients.web_url, s.baseUrl);
    assert.equal(clients.mcp_manage_url, `${s.baseUrl}/mcp-manage`);
    assert.equal(clients.skill_url, `${s.baseUrl}/api/skill`);
    assert.match(clients.skill_source_path, /SKILL\.md$/);
    for (const target of ['generic', 'vscode', 'commandcode', 'opencode'] as const) {
      const prompt = clients.setup_prompts[target];
      assert.equal(typeof prompt, 'string');
      assert.ok(prompt.includes(`${s.baseUrl}/mcp`), `${target} Setup Prompt 缺少 MCP 端点`);
      assert.ok(prompt.includes(s.token), `${target} Setup Prompt 缺少 mcpToken`);
      assert.ok(prompt.includes(`${s.baseUrl}/api/skill`), `${target} Setup Prompt 缺少技能在线地址`);
      assert.ok(prompt.includes('SKILL.md'), `${target} Setup Prompt 缺少技能文件指引`);
    }
    assert.ok(clients.setup_prompts.vscode.includes('.mcp.json'));
    assert.ok(clients.setup_prompts.commandcode.includes('cmd mcp add'));
    assert.ok(clients.setup_prompts.opencode.includes('opencode.json'));
    assert.ok(clients.setup_prompts.generic.includes('server/discover'));

    const skillRes = await fetch(`${s.baseUrl}/api/skill`);
    assert.equal(skillRes.status, 200);
    assert.match(skillRes.headers.get('content-type') ?? '', /text\/markdown/);
    const skillText = await skillRes.text();
    assert.ok(skillText.length > 1000);
    assert.ok(skillText.includes('mistake-book'));

    const mdSkillRes = await fetch(`${s.baseUrl}/api/md-import/skill`);
    assert.equal(mdSkillRes.status, 200);
    const mdSkill = (await mdSkillRes.json()) as { filename: string; content: string };
    assert.equal(mdSkill.filename, 'mistakebook-md-import-skill.md');
    assert.ok(mdSkill.content.includes('## 基本信息'));
    assert.ok(mdSkill.content.includes('科目 > 大类 > 细类'));
    assert.ok(mdSkill.content.includes('create：'));
    assert.ok(mdSkill.content.includes('函数的概念与性质'));
    assert.ok(mdSkill.content.includes('单调性'));

    const createRes = await fetch(`${s.baseUrl}/api/questions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        subject: '物理',
        question_type: '单选题',
        content_md: '关于匀变速直线运动的选择题',
        error_type: '意外',
      }),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as any;
    assert.ok(created.id);
    assert.equal(created.subject, '物理');

    const list = (await fetch(
      `${s.baseUrl}/api/questions?q=${encodeURIComponent('匀变速直线运动')}&subject=${encodeURIComponent('物理')}`,
    ).then((r) => r.json())) as any;
    assert.equal(list.total, 1);
    assert.equal(list.items[0].id, created.id);

    const patched = (await fetch(`${s.baseUrl}/api/questions/${created.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mastery_score: 1.5 }),
    }).then((r) => r.json())) as any;
    assert.equal(patched.mastery_score, 1.5);

    const bytes = new Uint8Array([1, 2, 3, 4, 5]);
    const uploadBody = {
      kind: 'question_image',
      mime_type: 'image/png',
      data_base64: Buffer.from(bytes).toString('base64'),
      filename: 't.png',
    };
    const upRes = await fetch(`${s.baseUrl}/api/assets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(uploadBody),
    });
    assert.equal(upRes.status, 201);
    const asset = (await upRes.json()) as any;
    assert.equal(asset.size_bytes, 5);

    const up2 = await fetch(`${s.baseUrl}/api/assets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(uploadBody),
    });
    assert.equal(up2.status, 200);
    const asset2 = (await up2.json()) as any;
    assert.equal(asset2.deduplicated, true);
    assert.equal(asset2.id, asset.id);

    const getRes = await fetch(`${s.baseUrl}/api/assets/${asset.id}`);
    assert.equal(getRes.status, 200);
    assert.equal(getRes.headers.get('content-type'), 'image/png');
    const etag = getRes.headers.get('etag');
    assert.equal(etag, `"${asset.sha256}"`);
    assert.match(getRes.headers.get('cache-control') ?? '', /immutable/);
    const bodyBytes = new Uint8Array(await getRes.arrayBuffer());
    assert.deepEqual([...bodyBytes], [...bytes]);

    const res304 = await fetch(`${s.baseUrl}/api/assets/${asset.id}`, {
      headers: { 'If-None-Match': etag ?? '' },
    });
    assert.equal(res304.status, 304);
    assert.equal((await fetch(`${s.baseUrl}/api/assets/nope`)).status, 404);

    const locked = await fetch(`${s.baseUrl}/api/major-categories`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'x' }),
    });
    assert.equal(locked.status, 403);
    const lockedJson = (await locked.json()) as any;
    assert.equal(lockedJson.error.code, 'MAJOR_CATEGORY_LOCKED');

    const shutdown = await fetch(`${s.baseUrl}/api/shutdown`, { method: 'POST' });
    assert.equal(shutdown.status, 200);
    await sleep(30);
    assert.equal(s.getShutdownCalls(), 1);

    const hostGuardStatus = await new Promise<number>((resolve, reject) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port: s.port,
          path: '/api/health',
          method: 'GET',
          headers: { Host: 'evil.example' },
        },
        (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        },
      );
      req.on('error', reject);
      req.end();
    });
    assert.equal(hostGuardStatus, 403);
  } finally {
    await s.app.close();
  }
});

test('SSE 实时通道：system:connected、ui_navigate / ui_apply_filters 事件与 delivered 计数', async () => {
  const s = await startApp();
  try {
    const ac = new AbortController();
    const sseRes = await fetch(`${s.baseUrl}/api/events`, {
      signal: ac.signal,
      headers: { Accept: 'text/event-stream' },
    });
    assert.equal(sseRes.status, 200);
    assert.match(sseRes.headers.get('content-type') ?? '', /text\/event-stream/);
    const reader = sseRes.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    async function readEvent(): Promise<any> {
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        const boundary = buffer.indexOf('\n\n');
        if (boundary !== -1) {
          const raw = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);
          const dataLine = raw.split('\n').find((line) => line.startsWith('data:'));
          if (dataLine) return JSON.parse(dataLine.slice('data:'.length).trim());
          continue;
        }
        const { value, done } = await reader.read();
        if (done) throw new Error('SSE 流已结束');
        buffer += decoder.decode(value, { stream: true });
      }
      throw new Error('读取 SSE 事件超时');
    }

    const connected = await readEvent();
    assert.equal(connected.type, 'system:connected');
    assert.equal(typeof connected.payload.client_id, 'string');

    const nav = await callToolModern(s.baseUrl, s.token, 'ui_navigate', { page: 'manage' });
    assert.equal(nav.status, 200);
    assert.equal(nav.json.result?.isError, undefined);
    assert.equal(nav.json.result?.structuredContent.delivered, 1);
    assert.equal(nav.json.result?.structuredContent.payload.page, 'manage');
    const navEvent = await readEvent();
    assert.equal(navEvent.type, 'ui:navigate');
    assert.equal(navEvent.payload.page, 'manage');

    const filterCall = await callToolModern(s.baseUrl, s.token, 'ui_apply_filters', {
      subject: '数学',
      mastery_lt: 1.5,
      q: '导数',
    });
    assert.equal(filterCall.json.result?.structuredContent.payload.filters.subject, '数学');
    assert.equal(filterCall.json.result?.structuredContent.payload.filters.mastery_lt, 1.5);
    const filterEvent = await readEvent();
    assert.equal(filterEvent.type, 'ui:apply-filters');
    assert.equal(filterEvent.payload.filters.subject, '数学');
    assert.equal(filterEvent.payload.filters.q, '导数');

    ac.abort();
    await sleep(80);

    const offline = await callToolModern(s.baseUrl, s.token, 'ui_navigate', { page: 'practice' });
    assert.equal(offline.json.result?.structuredContent.delivered, 0);
    assert.equal(typeof offline.json.result?.structuredContent.note, 'string');
  } finally {
    await s.app.close();
  }
});

test('MCP 2026-07-28：鉴权、server/discover、tools/list、请求头校验、Origin 与错误码', async () => {
  const s = await startApp();
  try {
    const discoverBody = {
      jsonrpc: '2.0',
      id: 'discover-1',
      method: 'server/discover',
      params: {
        _meta: {
          ...MODERN_META,
          'io.modelcontextprotocol/clientInfo': { name: 'test-client', version: '1.0.0' },
        },
      },
    };
    const discoverHeaders = { 'MCP-Protocol-Version': '2026-07-28', 'Mcp-Method': 'server/discover' };

    const noAuth = await fetch(`${s.baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(discoverBody),
    });
    assert.equal(noAuth.status, 401);
    assert.match(noAuth.headers.get('www-authenticate') ?? '', /Bearer/);
    assert.equal((await postMcp(s.baseUrl, 'wrong-token', discoverBody, discoverHeaders)).status, 401);

    const discoverRes = await postMcp(s.baseUrl, s.token, discoverBody, discoverHeaders);
    assert.equal(discoverRes.status, 200);
    const dj = (await discoverRes.json()) as any;
    assert.equal(dj.result.resultType, 'complete');
    assert.deepEqual(dj.result.supportedVersions, [
      '2026-07-28',
      '2025-11-25',
      '2025-06-18',
      '2025-03-26',
    ]);
    assert.deepEqual(dj.result.capabilities, { tools: {} });
    assert.equal(dj.result.ttlMs, 3600000);
    assert.equal(dj.result.cacheScope, 'private');
    assert.equal(dj.result._meta['io.modelcontextprotocol/serverInfo'].name, 'MistakeBook');
    assert.equal(typeof dj.result.instructions, 'string');

    const missingHeader = await postMcp(s.baseUrl, s.token, discoverBody, {});
    assert.equal(missingHeader.status, 400);
    assert.equal(((await missingHeader.json()) as any).error.code, -32020);

    const mismatch = await postMcp(s.baseUrl, s.token, discoverBody, {
      'MCP-Protocol-Version': '2026-07-28',
      'Mcp-Method': 'tools/list',
    });
    assert.equal(mismatch.status, 400);
    assert.equal(((await mismatch.json()) as any).error.code, -32020);

    const missingMeta = await postMcp(
      s.baseUrl,
      s.token,
      {
        jsonrpc: '2.0',
        id: 2,
        method: 'server/discover',
        params: { _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' } },
      },
      discoverHeaders,
    );
    assert.equal(missingMeta.status, 400);
    assert.equal(((await missingMeta.json()) as any).error.code, -32602);

    const unsupported = await postMcp(
      s.baseUrl,
      s.token,
      {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/list',
        params: {
          _meta: {
            'io.modelcontextprotocol/protocolVersion': '2025-11-25',
            'io.modelcontextprotocol/clientCapabilities': {},
          },
        },
      },
      { 'MCP-Protocol-Version': '2025-11-25', 'Mcp-Method': 'tools/list' },
    );
    assert.equal(unsupported.status, 400);
    const uj = (await unsupported.json()) as any;
    assert.equal(uj.error.code, -32022);
    assert.ok(uj.error.data.supported.includes('2026-07-28'));
    assert.equal(uj.error.data.requested, '2025-11-25');

    const listBody = {
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/list',
      params: { _meta: MODERN_META },
    };
    const listRes = await postMcp(s.baseUrl, s.token, listBody, {
      'MCP-Protocol-Version': '2026-07-28',
      'Mcp-Method': 'tools/list',
    });
    assert.equal(listRes.status, 200);
    const lj = (await listRes.json()) as any;
    assert.equal(lj.result.resultType, 'complete');
    assert.equal(lj.result.ttlMs, 60000);
    assert.equal(lj.result.cacheScope, 'private');
    const tools = lj.result.tools as Array<{ name: string; inputSchema: Record<string, unknown> }>;
    assert.equal(tools.length, 19);
    const names = tools.map((tool) => tool.name);
    assert.equal(names.length, new Set(names).size);
    for (const required of [
      'search_questions',
      'get_question',
      'get_stats',
      'create_question',
      'update_question',
      'soft_delete_question',
      'upload_asset_base64',
      'list_knowledge_tags',
      'propose_new_minor_tag',
      'create_minor_tag',
      'ui_navigate',
      'ui_apply_filters',
      'ui_load_practice_queue',
      'ui_open_question',
      'ui_trigger_export_view',
      'wait_next_help_request',
      'list_pending_help_requests',
      'get_help_request',
      'submit_help_reply',
    ]) {
      assert.ok(names.includes(required), `缺少 MCP 工具：${required}`);
    }
    assert.equal(names.some((name) => /hard|permanent/.test(name)), false);
    const navTool = tools.find((tool) => tool.name === 'ui_navigate');
    const navProps = (
      navTool?.inputSchema as { properties?: { page?: { enum?: string[] } } } | undefined
    )?.properties;
    assert.ok(navProps?.page?.enum?.includes('mcp'), 'ui_navigate 应支持 mcp（MCP 管理页）');
    for (const tool of tools) {
      assert.equal(tool.inputSchema.type, 'object');
    }

    const listRes2 = await postMcp(s.baseUrl, s.token, listBody, {
      'MCP-Protocol-Version': '2026-07-28',
      'Mcp-Method': 'tools/list',
    });
    const lj2 = (await listRes2.json()) as any;
    assert.deepEqual(
      lj2.result.tools.map((tool: any) => tool.name),
      names,
      'tools/list 顺序应确定一致',
    );

    const callBody = {
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: {
        name: 'list_knowledge_tags',
        arguments: { subject: '数学' },
        _meta: MODERN_META,
      },
    };
    const noName = await postMcp(s.baseUrl, s.token, callBody, {
      'MCP-Protocol-Version': '2026-07-28',
      'Mcp-Method': 'tools/call',
    });
    assert.equal(noName.status, 400);
    assert.equal(((await noName.json()) as any).error.code, -32020);

    const wrongName = await postMcp(s.baseUrl, s.token, callBody, {
      'MCP-Protocol-Version': '2026-07-28',
      'Mcp-Method': 'tools/call',
      'Mcp-Name': 'other_tool',
    });
    assert.equal(wrongName.status, 400);
    assert.equal(((await wrongName.json()) as any).error.code, -32020);

    const goodCall = await postMcp(s.baseUrl, s.token, callBody, {
      'MCP-Protocol-Version': '2026-07-28',
      'Mcp-Method': 'tools/call',
      'Mcp-Name': 'list_knowledge_tags',
    });
    assert.equal(goodCall.status, 200);
    const gcj = (await goodCall.json()) as any;
    assert.equal(gcj.result.resultType, 'complete');
    assert.equal(gcj.result.structuredContent.subjects[0].majors.length, 18);

    const evilOrigin = await postMcp(s.baseUrl, s.token, discoverBody, {
      ...discoverHeaders,
      Origin: 'https://evil.example',
    });
    assert.equal(evilOrigin.status, 403);
    const allowedOrigin = await postMcp(s.baseUrl, s.token, discoverBody, {
      ...discoverHeaders,
      Origin: s.baseUrl,
    });
    assert.equal(allowedOrigin.status, 200);

    const getRes = await fetch(`${s.baseUrl}/mcp`);
    assert.equal(getRes.status, 405);
    assert.equal(getRes.headers.get('allow'), 'POST');

    const parseErr = await fetch(`${s.baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${s.token}`,
      },
      body: '{bad',
    });
    assert.equal(parseErr.status, 400);
    assert.equal(((await parseErr.json()) as any).error.code, -32700);

    const unknownMethod = await postMcp(
      s.baseUrl,
      s.token,
      {
        jsonrpc: '2.0',
        id: 9,
        method: 'tools/nope',
        params: { _meta: MODERN_META },
      },
      { 'MCP-Protocol-Version': '2026-07-28', 'Mcp-Method': 'tools/nope' },
    );
    assert.equal(unknownMethod.status, 404);
    assert.equal(((await unknownMethod.json()) as any).error.code, -32601);
  } finally {
    await s.app.close();
  }
});

test('MCP 工具：受控标签、录题/筛选/更新/软删、资源上传与统计', async () => {
  const s = await startApp();
  try {
    const tags = await callToolModern(s.baseUrl, s.token, 'list_knowledge_tags', { subject: '数学' });
    assert.equal(tags.status, 200);
    assert.equal(tags.json.result?.isError, undefined);
    assert.equal(tags.json.result?.resultType, 'complete');
    const mathMajors = tags.json.result?.structuredContent.subjects[0].majors as any[];
    assert.equal(mathMajors.length, 18);
    const complexMajor = mathMajors.find((major) => major.name === '复数');
    const majorId = complexMajor.id as number;
    const minorId = complexMajor.minors.find((minor: any) => minor.name === '共轭与模').id as number;

    const pending = await callToolModern(s.baseUrl, s.token, 'create_minor_tag', {
      major_id: majorId,
      name: '三角形式',
    });
    assert.equal(pending.json.result?.structuredContent.created, false);
    assert.equal(pending.json.result?.structuredContent.pending, true);
    const approvalId = pending.json.result?.structuredContent.approval.id as string;

    const approve = (await fetch(`${s.baseUrl}/api/pending-tag-approvals/${approvalId}/approve`, {
      method: 'POST',
    }).then((r) => r.json())) as any;
    assert.equal(approve.created_minor, true);
    assert.equal(approve.minor.created_by, 'ai_approved');

    const createdMinor = await callToolModern(s.baseUrl, s.token, 'create_minor_tag', {
      major_id: majorId,
      name: '棣莫弗定理',
      approved_by_user: true,
    });
    assert.equal(createdMinor.json.result?.structuredContent.created, true);
    assert.equal(createdMinor.json.result?.structuredContent.minor.name, '棣莫弗定理');

    const proposed = await callToolModern(s.baseUrl, s.token, 'propose_new_minor_tag', {
      subject: '数学',
      major_id: majorId,
      proposed_name: '复数与向量',
      reason: '题目综合考查复数与平面向量',
    });
    assert.equal(proposed.json.result?.structuredContent.approval.status, 'pending');

    const up = await callToolModern(s.baseUrl, s.token, 'upload_asset_base64', {
      kind: 'question_image',
      mime_type: 'image/webp',
      data_base64: Buffer.from('img-data').toString('base64'),
      filename: 'q.webp',
    });
    assert.equal(up.json.result?.isError, undefined);
    const assetId = up.json.result?.structuredContent.id as string;

    const cq = await callToolModern(s.baseUrl, s.token, 'create_question', {
      subject: '数学',
      question_type: '解答题',
      content_md: '已知复数 $z$ 满足 $|z|=1$，求共轭与模的相关性质',
      content_images: [{ asset_id: assetId }],
      error_type: '卡在某个关键步骤上',
      minor_ids: [minorId],
      source: '2026 模拟卷',
    });
    assert.equal(cq.json.result?.isError, undefined);
    const q = cq.json.result?.structuredContent as any;
    assert.equal(q.subject, '数学');
    assert.equal(q.tags[0].minor_id, minorId);

    const gq = await callToolModern(s.baseUrl, s.token, 'get_question', { id: q.id });
    assert.equal(gq.json.result?.structuredContent.id, q.id);

    const sqShort = await callToolModern(s.baseUrl, s.token, 'search_questions', { q: '复数' });
    assert.equal(sqShort.json.result?.structuredContent.total, 1);
    const sq = await callToolModern(s.baseUrl, s.token, 'search_questions', {
      subject: '数学',
      error_type: '卡在某个关键步骤上',
      minor_ids: [minorId],
      has_image: true,
    });
    assert.equal(sq.json.result?.structuredContent.total, 1);

    const uq = await callToolModern(s.baseUrl, s.token, 'update_question', {
      id: q.id,
      mastery_score: 1.5,
      key_idea_md: '共轭复数的几何意义',
    });
    assert.equal(uq.json.result?.structuredContent.mastery_score, 1.5);
    assert.equal(uq.json.result?.structuredContent.key_idea_md, '共轭复数的几何意义');

    const stats = await callToolModern(s.baseUrl, s.token, 'get_stats', {});
    assert.equal(stats.json.result?.structuredContent.overall.total_questions, 1);

    const del = await callToolModern(s.baseUrl, s.token, 'soft_delete_question', { id: q.id });
    assert.ok(del.json.result?.structuredContent.deleted_at);
    const afterDel = await callToolModern(s.baseUrl, s.token, 'search_questions', {});
    assert.equal(afterDel.json.result?.structuredContent.total, 0);

    const badTool = await callToolModern(s.baseUrl, s.token, 'get_question', { id: `${q.id}-nope` });
    assert.equal(badTool.status, 200);
    assert.equal(badTool.json.result?.isError, true);
    assert.match(badTool.json.result?.content?.[0]?.text ?? '', /QUESTION_NOT_FOUND/);

    const unknownTool = await callToolModern(s.baseUrl, s.token, 'nope_tool', {});
    assert.equal(unknownTool.status, 200);
    assert.equal(unknownTool.json.error?.code, -32602);
  } finally {
    await s.app.close();
  }
});

test('MCP 求助双通道：wait_next_help_request 多模态返回、list/get、submit_help_reply 落库', async () => {
  const s = await startApp();
  try {
    const db = s.app.runtime.dbHandle.get();
    const q = createQuestion(db, {
      subject: '化学',
      question_type: '单选题',
      content_md: '关于 $\\ce{2Na + 2H2O -> 2NaOH + H2}$ 的说法正确的是',
      minor_ids: [findMinorId(db, '化学', '海水中的重要元素——钠和氯', '钠及其氧化物/碳酸盐')],
    });
    const annPng = uploadTestAsset(db, 'annotation_png', 'annotation-bytes', 'image/png', 'ann.png');
    const annJson = uploadTestAsset(db, 'annotation_json', '{"strokes":[]}', 'application/json', 'ann.json');
    const draftPng = uploadTestAsset(db, 'draft_png', 'draft-bytes', 'image/png', 'd0.png');
    const draftJson = uploadTestAsset(db, 'draft_json', '{"strokes":[1]}', 'application/json', 'd0.json');

    const emptyWait = await callToolModern(s.baseUrl, s.token, 'wait_next_help_request', { timeout_sec: 0 });
    assert.equal(emptyWait.json.result?.structuredContent.timed_out, true);
    assert.equal(emptyWait.json.result?.structuredContent.request, null);

    // 通道 1：长轮询挂起，等待 REST 创建求助请求
    const waitPromise = callToolModern(s.baseUrl, s.token, 'wait_next_help_request', { timeout_sec: 5 }, 101);
    await sleep(120);
    const createdRes = await fetch(`${s.baseUrl}/api/ai-requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question_id: q.id,
        action_type: 'submit',
        user_note: '我算到最后一步',
        annotation_png_asset_id: annPng.id,
        annotation_json_asset_id: annJson.id,
        draft_pages: [{ page_index: 0, json_asset_id: draftJson.id, png_asset_id: draftPng.id }],
      }),
    });
    assert.equal(createdRes.status, 201);
    const reqRecord = (await createdRes.json()) as any;

    const waitRes = await waitPromise;
    assert.equal(waitRes.status, 200);
    const wr = waitRes.json.result as any;
    assert.equal(wr.resultType, 'complete');
    assert.equal(wr.isError, undefined);
    const context = wr.structuredContent;
    assert.equal(context.request.id, reqRecord.id);
    assert.equal(context.request.status, 'processing');
    assert.equal(context.question.id, q.id);
    assert.deepEqual(context.session_button_history, ['submit']);
    assert.equal(context.images.length, 2);

    const imageBlocks = (wr.content as any[]).filter((block) => block.type === 'image');
    assert.equal(imageBlocks.length, 2);
    assert.equal(imageBlocks[0].mimeType, 'image/png');
    assert.equal(imageBlocks[1].data, Buffer.from('draft-bytes').toString('base64'));
    const textBlock = (wr.content as any[]).find((block) => block.type === 'text');
    assert.equal(JSON.parse(textBlock.text).request.id, reqRecord.id);

    const pendingList = await callToolModern(s.baseUrl, s.token, 'list_pending_help_requests', {});
    assert.equal(pendingList.json.result?.structuredContent.count, 0);

    const reply = await callToolModern(s.baseUrl, s.token, 'submit_help_reply', {
      request_id: reqRecord.id,
      reply_md: '过程正确，但最后一步漏了电子转移守恒。',
      suggested_error_type: '卡在某个关键步骤上',
      suggested_score_delta: 0.5,
    });
    const rr = reply.json.result?.structuredContent;
    assert.equal(rr.request.status, 'answered');
    assert.ok(rr.attempt_log);
    assert.equal(rr.applied_score_delta, 0.5);
    assert.equal(rr.mastery_score, 0.5);

    const gq = await callToolModern(s.baseUrl, s.token, 'get_question', { id: q.id });
    assert.equal(gq.json.result?.structuredContent.mastery_score, 0.5);
    assert.equal(gq.json.result?.structuredContent.attempt_logs.length, 1);

    // 通道 2：pending 列表 → get_help_request → submit_help_reply
    const created2 = (await fetch(`${s.baseUrl}/api/ai-requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question_id: q.id,
        action_type: 'no_idea',
        annotation_png_asset_id: annPng.id,
      }),
    }).then((r) => r.json())) as any;

    const pending2 = await callToolModern(s.baseUrl, s.token, 'list_pending_help_requests', {});
    assert.equal(pending2.json.result?.structuredContent.count, 1);
    assert.equal(pending2.json.result?.structuredContent.items[0].id, created2.id);
    assert.equal(pending2.json.result?.structuredContent.items[0].question_subject, '化学');

    const getHelp = await callToolModern(s.baseUrl, s.token, 'get_help_request', { id: created2.id });
    const gh = getHelp.json.result as any;
    assert.equal(gh.structuredContent.request.id, created2.id);
    assert.equal(gh.structuredContent.session_button_history.length, 1);
    assert.equal(gh.structuredContent.session_button_history[0], 'no_idea');
    assert.equal((gh.content as any[]).filter((block) => block.type === 'image').length, 1);

    const reply2 = await callToolModern(s.baseUrl, s.token, 'submit_help_reply', {
      request_id: created2.id,
      reply_md: '可以从氧化还原角度看钠与水反应',
    });
    assert.equal(reply2.json.result?.structuredContent.attempt_log, null);
    assert.equal(reply2.json.result?.structuredContent.request.status, 'answered');

    const restPending = (await fetch(`${s.baseUrl}/api/ai-requests?status=pending`).then((r) =>
      r.json(),
    )) as any;
    assert.equal(restPending.count, 0);

    const created3 = (await fetch(`${s.baseUrl}/api/ai-requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question_id: q.id, action_type: 'stuck' }),
    }).then((r) => r.json())) as any;
    const restReply = (await fetch(`${s.baseUrl}/api/ai-requests/${created3.id}/reply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reply_md: '下一步先标出化合价变化' }),
    }).then((r) => r.json())) as any;
    assert.equal(restReply.request.status, 'answered');
  } finally {
    await s.app.close();
  }
});

test('MCP 2025-11-25 legacy：initialize、notifications/initialized、tools/list 与 tools/call', async () => {
  const s = await startApp();
  try {
    const init = await postMcp(s.baseUrl, s.token, {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-11-25',
        capabilities: {},
        clientInfo: { name: 'legacy-client', version: '1.0.0' },
      },
    });
    assert.equal(init.status, 200);
    const ij = (await init.json()) as any;
    assert.equal(ij.result.protocolVersion, '2025-11-25');
    assert.ok(ij.result.capabilities.tools);
    assert.equal(ij.result.serverInfo.name, 'MistakeBook');
    assert.equal('resultType' in ij.result, false);

    const initOld = await postMcp(s.baseUrl, s.token, {
      jsonrpc: '2.0',
      id: 2,
      method: 'initialize',
      params: {
        protocolVersion: '2024-01-01',
        capabilities: {},
        clientInfo: { name: 'old-client', version: '0.1' },
      },
    });
    assert.equal(((await initOld.json()) as any).result.protocolVersion, '2025-11-25');

    const notif = await postMcp(s.baseUrl, s.token, {
      jsonrpc: '2.0',
      method: 'notifications/initialized',
    });
    assert.equal(notif.status, 202);
    assert.equal(await notif.text(), '');

    const ping = await postMcp(s.baseUrl, s.token, { jsonrpc: '2.0', id: 3, method: 'ping' });
    assert.deepEqual(((await ping.json()) as any).result, {});

    const list = await postMcp(
      s.baseUrl,
      s.token,
      { jsonrpc: '2.0', id: 4, method: 'tools/list' },
      { 'MCP-Protocol-Version': '2025-11-25' },
    );
    assert.equal(list.status, 200);
    const lj = (await list.json()) as any;
    assert.equal(lj.result.tools.length, 19);
    assert.equal('resultType' in lj.result, false);

    const call = await postMcp(
      s.baseUrl,
      s.token,
      {
        jsonrpc: '2.0',
        id: 5,
        method: 'tools/call',
        params: { name: 'search_questions', arguments: {} },
      },
      { 'MCP-Protocol-Version': '2025-11-25' },
    );
    assert.equal(call.status, 200);
    const cj = (await call.json()) as any;
    assert.equal(cj.result.isError, undefined);
    assert.equal(cj.result.structuredContent.total, 0);
    assert.equal('resultType' in cj.result, false);

    const unknown = await postMcp(s.baseUrl, s.token, {
      jsonrpc: '2.0',
      id: 6,
      method: 'resources/list',
    });
    assert.equal(unknown.status, 200);
    assert.equal(((await unknown.json()) as any).error.code, -32601);

    const batch = await postMcp(s.baseUrl, s.token, [{ jsonrpc: '2.0', id: 1, method: 'ping' }]);
    assert.equal(batch.status, 400);
    assert.equal(((await batch.json()) as any).error.code, -32600);
  } finally {
    await s.app.close();
  }
});
