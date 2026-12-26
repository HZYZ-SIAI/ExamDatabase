<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { openURL, rizui_button, rizui_card, rizui_code, rizui_infobox } from 'riz-ui';
import { api } from '@/api/client';
import type { AppInfo, McpClientBundle, McpSetupTarget } from '@/api/types';
import { toast } from '@/stores/toasts';
import { errorMessage } from '@/utils/format';

type McpTab = 'vscode' | 'commandcode' | 'opencode';

const SETUP_TARGETS: Array<{ id: McpSetupTarget; label: string; icon: string }> = [
  { id: 'generic', label: '通用 AI', icon: 'fa-solid fa-robot' },
  { id: 'vscode', label: 'VS Code', icon: 'fa-solid fa-code' },
  { id: 'commandcode', label: 'Command Code', icon: 'fa-solid fa-terminal' },
  { id: 'opencode', label: 'OpenCode', icon: 'fa-solid fa-cube' },
];

const SETUP_TARGET_HINTS: Record<McpSetupTarget, string> = {
  generic: '让 AI 自行识别当前客户端（VS Code / Command Code / OpenCode），写出对应 MCP 配置、安装技能并验证连接。',
  vscode: '让 AI 写入工作区 .mcp.json / ~/.copilot/mcp-config.json（或旧版 .vscode/mcp.json），并把技能安装到 ~/.agents/skills/mistake-book/SKILL.md。',
  commandcode: '让 AI 执行 cmd mcp add 或写入 ~/.commandcode/mcp.json，并把技能安装到 ~/.commandcode/skills/mistake-book/SKILL.md。',
  opencode: '让 AI 合并 opencode.json 的 mcp.servers 配置，并把技能安装到 ~/.agents/skills/mistake-book/SKILL.md。',
};

const MCP_TABS: Array<{ id: McpTab; label: string; icon: string }> = [
  { id: 'vscode', label: 'VS Code', icon: 'fa-solid fa-code' },
  { id: 'commandcode', label: 'Command Code', icon: 'fa-solid fa-terminal' },
  { id: 'opencode', label: 'OpenCode', icon: 'fa-solid fa-cube' },
];

const info = ref<AppInfo | null>(null);
const mcpClients = ref<McpClientBundle | null>(null);
const loading = ref(false);
const mcpTab = ref<McpTab>('vscode');
const setupTarget = ref<McpSetupTarget>('generic');

const protocolText = computed(() => {
  const current = info.value;
  if (!current) return '—';
  return `现代 ${current.mcp_protocol_versions.modern.join(' / ')}；legacy ${current.mcp_protocol_versions.legacy.join(' / ')}`;
});

const setupPrompt = computed(() => mcpClients.value?.setup_prompts[setupTarget.value] ?? '');

const setupTargetHint = computed(() => SETUP_TARGET_HINTS[setupTarget.value]);

const skillUrl = computed(() => {
  if (mcpClients.value?.skill_url) return mcpClients.value.skill_url;
  return typeof window !== 'undefined' ? `${window.location.origin}/api/skill` : '/api/skill';
});

const mcpCode = computed(() => {
  const clients = mcpClients.value;
  if (!clients) return '';
  const data =
    mcpTab.value === 'vscode'
      ? clients.vscode_portable
      : mcpTab.value === 'commandcode'
        ? clients.commandcode_config
        : clients.opencode_config;
  return JSON.stringify(data, null, 2);
});

const vscodeEditorManagedCode = computed(() =>
  mcpClients.value ? JSON.stringify(mcpClients.value.vscode_editor_managed, null, 2) : '',
);

const skillPathEntries = computed<Array<[string, string]>>(() =>
  mcpClients.value ? Object.entries(mcpClients.value.skill_paths) : [],
);

async function refreshAll(): Promise<void> {
  if (loading.value) return;
  loading.value = true;
  try {
    const [infoResult, clientsResult] = await Promise.all([api.getInfo(), api.getMcpClients()]);
    info.value = infoResult;
    mcpClients.value = clientsResult;
  } catch (error) {
    toast.error('加载 MCP 管理信息失败', errorMessage(error));
  } finally {
    loading.value = false;
  }
}

onMounted(() => {
  void refreshAll();
});

function showMcpTab(tab: McpTab): void {
  mcpTab.value = tab;
}

function selectSetupTarget(target: McpSetupTarget): void {
  setupTarget.value = target;
}

function openSkillFile(): void {
  openURL(skillUrl.value);
}
</script>

<template>
  <div>
    <div class="page-head">
      <div>
        <h1><i class="fa-solid fa-plug"></i> MCP 管理</h1>
        <p>
          集中管理 MCP 端点、Bearer Token、三端客户端配置、SKILL.md 技能文件与一键 Setup Prompt；
          把 Setup Prompt 发给 AI，让 AI 自行配置 MCP、阅读并安装技能、验证连接。
        </p>
      </div>
      <div class="page-head-actions">
        <rizui_button text="刷新" l-icon="fa-solid fa-rotate" :disabled="loading" @click="refreshAll" />
        <rizui_button text="打开 SKILL.md" l-icon="fa-solid fa-file-lines" @click="openSkillFile" />
      </div>
    </div>

    <rizui_infobox
      type="warn"
      text="本页的 Setup Prompt、客户端配置与令牌均包含本机 MCP Bearer Token（保存在 data/config.json）。仅复制到你信任的本地 AI 客户端或配置文件，切勿提交到公开仓库或公开分享。"
    />

    <rizui_card
      title="快速配置提示词（Setup Prompt）— 一键交给 AI 自动配置"
      icon="fa-solid fa-wand-magic-sparkles"
      desc="选择目标客户端，复制下方提示词发给 AI（VS Code Copilot / Command Code / OpenCode 等）。提示词已内嵌真实端口、mcpToken、技能在线地址与本地路径、客户端配置 JSON：AI 会写入 MCP 配置、下载/安装并阅读 SKILL.md、设置 Bearer 鉴权，再调用 server/discover / tools/list / 只读工具验证连通性。"
    >
      <div v-if="mcpClients">
        <div class="mcp-tab-buttons">
          <rizui_button
            v-for="target in SETUP_TARGETS"
            :key="target.id"
            :text="target.label"
            :l-icon="target.icon"
            :primary="setupTarget === target.id"
            @click="selectSetupTarget(target.id)"
          />
        </div>
        <div class="mcp-setup-hint">
          <i class="fa-solid fa-circle-info"></i> {{ setupTargetHint }}
        </div>
        <rizui_code block lang="markdown" :code="setupPrompt" height="380px" />
        <div class="mb-row" style="margin-top: 10px; justify-content: space-between">
          <span class="mb-field-hint" style="margin-top: 0">
            <i class="fa-solid fa-copy"></i> 点击代码块右上角的复制按钮，把整段提示词粘贴给 AI 即可。
          </span>
          <rizui_button
            text="预览技能原文（/api/skill）"
            l-icon="fa-solid fa-file-lines"
            @click="openSkillFile"
          />
        </div>
      </div>
      <div v-else class="mb-muted">
        <i class="fa-solid fa-spinner fa-spin"></i> 正在生成 Setup Prompt…
      </div>
    </rizui_card>

    <rizui_card
      title="MCP 连接信息"
      icon="fa-solid fa-circle-info"
      desc="MCP 服务与网页端、数据目录运行在同一进程；端口以 data/config.json 或环境变量 MISTAKEBOOK_PORT 为准。"
    >
      <div v-if="mcpClients && info" class="info-grid">
        <div class="info-item">
          <span class="info-label">MCP 端点（Streamable HTTP）</span>
          <span class="info-value">{{ mcpClients.endpoint }}</span>
        </div>
        <div class="info-item">
          <span class="info-label">MCP 协议版本</span>
          <span class="info-value">{{ protocolText }}</span>
        </div>
        <div class="info-item">
          <span class="info-label">网页端</span>
          <span class="info-value">{{ mcpClients.web_url }}/</span>
        </div>
        <div class="info-item">
          <span class="info-label">MCP 管理页</span>
          <span class="info-value">{{ mcpClients.mcp_manage_url }}</span>
        </div>
        <div class="info-item">
          <span class="info-label">Bearer Token（mcpToken）</span>
          <span class="info-value mcp-token-text">{{ mcpClients.token }}</span>
        </div>
        <div class="info-item">
          <span class="info-label">技能文件在线地址</span>
          <span class="info-value">{{ mcpClients.skill_url }}</span>
        </div>
        <div class="info-item">
          <span class="info-label">技能文件本地路径</span>
          <span class="info-value">{{ mcpClients.skill_source_path }}</span>
        </div>
      </div>
      <div v-else class="mb-muted">正在读取 MCP 连接信息…</div>
    </rizui_card>

    <rizui_card
      title="MCP 客户端配置（即抄即用）"
      icon="fa-solid fa-code"
      desc="以下 JSON 已填入本机真实端口与 mcpToken，可直接复制；令牌仅保存在 data/config.json，请勿公开分享。"
    >
      <div v-if="mcpClients">
        <div class="mcp-tab-buttons">
          <rizui_button
            v-for="tab in MCP_TABS"
            :key="tab.id"
            :text="tab.label"
            :l-icon="tab.icon"
            :primary="mcpTab === tab.id"
            @click="showMcpTab(tab.id)"
          />
        </div>
        <div class="mb-muted" style="margin-bottom: 8px">
          <template v-if="mcpTab === 'vscode'">
            写入工作区根 <code>.mcp.json</code> 或用户级 <code>~/.copilot/mcp-config.json</code>（Copilot 便携格式）；
            旧版编辑器托管配置见下方 <code>.vscode/mcp.json</code> 格式。
          </template>
          <template v-else-if="mcpTab === 'commandcode'">
            写入项目根 <code>.mcp.json</code> 或用户级 <code>~/.commandcode/mcp.json</code>；也可直接执行下方 CLI 命令。
          </template>
          <template v-else>
            合并进 <code>opencode.json</code>；OpenCode 默认先用 <code>server/discover</code> 探测
            2026-07-28，本服务已支持，无需设置 legacy。
          </template>
        </div>
        <rizui_code block lang="json" :code="mcpCode" height="290px" />

        <template v-if="mcpTab === 'vscode'">
          <div class="preview-section-title" style="margin-top: 12px">
            旧版编辑器托管格式（.vscode/mcp.json，Local harness）
          </div>
          <rizui_code block lang="json" :code="vscodeEditorManagedCode" height="200px" />
        </template>

        <template v-if="mcpTab === 'commandcode'">
          <div class="preview-section-title" style="margin-top: 12px">命令行等价写法</div>
          <rizui_code block lang="bash" :code="mcpClients.commandcode_cli" height="70px" />
        </template>

        <div class="mb-divider"></div>
        <div class="preview-section-title">技能文件（SKILL.md）放置路径</div>
        <ul class="mcp-notes">
          <li v-for="[key, value] in skillPathEntries" :key="key">
            <code>{{ key }}</code> → <code>{{ value }}</code>
          </li>
        </ul>
        <div class="preview-section-title" style="margin-top: 12px">说明</div>
        <ul class="mcp-notes">
          <li v-for="(note, index) in mcpClients.notes" :key="index">{{ note }}</li>
        </ul>
      </div>
      <div v-else class="mb-muted">正在生成 MCP 客户端配置…</div>
    </rizui_card>
  </div>
</template>
