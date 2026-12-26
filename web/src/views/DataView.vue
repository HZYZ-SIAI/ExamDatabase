<script setup lang="ts">
import { onMounted, reactive, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { openURL, rizui_button, rizui_card, rizui_dialog, rizui_infobox } from 'riz-ui';
import { api, backupDownloadUrl } from '@/api/client';
import type { AppInfo, BackupInfo } from '@/api/types';
import { liveState } from '@/stores/events';
import { toast } from '@/stores/toasts';
import { errorMessage, formatBytes, formatDateTime } from '@/utils/format';

const router = useRouter();
const info = ref<AppInfo | null>(null);
const backups = ref<BackupInfo[]>([]);
const retention = ref(20);
const shuttingDown = ref(false);

const busy = reactive({
  backup: false,
  gc: false,
  vacuum: false,
});

const webOrigin = typeof window !== 'undefined' ? window.location.origin : '';

interface ConfirmState {
  open: boolean;
  title: string;
  message: string;
  confirmText: string;
  danger: boolean;
  action: (() => Promise<void>) | null;
}

const confirmState = reactive<ConfirmState>({
  open: false,
  title: '',
  message: '',
  confirmText: '确认',
  danger: false,
  action: null,
});
const confirmBusy = ref(false);

async function loadInfo(): Promise<void> {
  try {
    info.value = await api.getInfo();
  } catch {
    // 忽略
  }
}

async function loadBackups(): Promise<void> {
  try {
    const result = await api.listBackups();
    backups.value = result.backups;
    retention.value = result.retention;
  } catch (error) {
    toast.error('加载备份列表失败', errorMessage(error));
  }
}

function refreshAll(): void {
  void loadInfo();
  void loadBackups();
}

function goMcpManage(): void {
  void router.push('/mcp-manage');
}

onMounted(() => {
  refreshAll();
});

watch(
  () => liveState.dataRevision,
  () => {
    void loadInfo();
    void loadBackups();
  },
);

function openConfirm(options: {
  title: string;
  message: string;
  confirmText?: string;
  danger?: boolean;
  action: () => Promise<void>;
}): void {
  confirmState.open = true;
  confirmState.title = options.title;
  confirmState.message = options.message;
  confirmState.confirmText = options.confirmText ?? '确认';
  confirmState.danger = options.danger ?? false;
  confirmState.action = options.action;
}

function closeConfirm(): void {
  if (confirmBusy.value) return;
  confirmState.open = false;
  confirmState.action = null;
}

function onConfirmShow(value: boolean): void {
  if (!value) closeConfirm();
}

async function runConfirm(): Promise<void> {
  const action = confirmState.action;
  if (!action) return;
  confirmBusy.value = true;
  try {
    await action();
    confirmState.open = false;
    confirmState.action = null;
  } catch {
    // 具体错误已在 action 内部 toast 提示；保留弹窗供用户重试 / 取消
  } finally {
    confirmBusy.value = false;
  }
}

async function createBackupNow(): Promise<void> {
  if (busy.backup) return;
  busy.backup = true;
  try {
    const backup = await api.createBackup();
    toast.success('热备份完成', `${backup.filename} · ${formatBytes(backup.size_bytes)}`);
    await loadBackups();
  } catch (error) {
    toast.error('热备份失败', errorMessage(error));
  } finally {
    busy.backup = false;
  }
}

function downloadBackup(backup: BackupInfo): void {
  openURL(backupDownloadUrl(backup.filename));
}

function askRestore(backup: BackupInfo): void {
  openConfirm({
    title: '恢复备份快照',
    message: `确定用备份「${backup.filename}」（${formatBytes(backup.size_bytes)}，${formatDateTime(backup.created_at)}）覆盖当前数据库吗？\n\n恢复前会自动生成一份 pre-restore 安全备份；若恢复失败会自动回滚。恢复期间服务无需重启。`,
    confirmText: '恢复此快照',
    danger: true,
    action: async () => {
      try {
        const result = await api.restoreBackup(backup.filename);
        toast.success('备份恢复完成', `已恢复 ${result.restored} · 安全备份 ${result.safety_backup}`);
        await Promise.all([loadBackups(), loadInfo()]);
      } catch (error) {
        toast.error('恢复备份失败', errorMessage(error));
        throw error;
      }
    },
  });
}

async function runGc(): Promise<void> {
  if (busy.gc) return;
  busy.gc = true;
  try {
    const result = await api.collectOrphanAssets();
    toast.success(
      '孤立资源清理完成',
      `删除 ${result.deleted_assets} 个资源，释放 ${formatBytes(result.freed_bytes)}`,
    );
  } catch (error) {
    toast.error('清理孤立资源失败', errorMessage(error));
  } finally {
    busy.gc = false;
  }
}

async function runVacuum(): Promise<void> {
  if (busy.vacuum) return;
  busy.vacuum = true;
  try {
    const result = await api.vacuum();
    toast.success(
      'VACUUM 完成',
      `数据库 ${formatBytes(result.size_before_bytes)} → ${formatBytes(result.size_after_bytes)}`,
    );
    await loadInfo();
  } catch (error) {
    toast.error('VACUUM 失败', errorMessage(error));
  } finally {
    busy.vacuum = false;
  }
}

function askShutdown(): void {
  openConfirm({
    title: '退出 MistakeBook',
    message:
      '将优雅停止 HTTP 服务、SSE 实时通道并安全关闭 SQLite 数据库连接（数据已落盘）。确认退出吗？\n\n退出后请重新运行 MistakeBook.exe 启动。',
    confirmText: '退出 MistakeBook',
    danger: true,
    action: async () => {
      try {
        await api.shutdown();
        shuttingDown.value = true;
        toast.warn('正在退出', 'MistakeBook 已停止服务，可以关闭此页面');
      } catch (error) {
        toast.error('退出请求失败', errorMessage(error));
        throw error;
      }
    },
  });
}
</script>

<template>
  <div>
    <div class="page-head">
      <div>
        <h1><i class="fa-solid fa-database"></i> 数据管理</h1>
        <p>VACUUM INTO 热备份 / 快照恢复、孤立资源清理与 VACUUM、服务信息与优雅退出；MCP 配置已移至「MCP 管理」页。</p>
      </div>
      <div class="page-head-actions">
        <rizui_button text="前往 MCP 管理" l-icon="fa-solid fa-plug" @click="goMcpManage" />
        <rizui_button text="刷新" l-icon="fa-solid fa-rotate" @click="refreshAll" />
        <rizui_button text="退出 MistakeBook" l-icon="fa-solid fa-power-off" danger @click="askShutdown" />
      </div>
    </div>

    <rizui_infobox
      v-if="shuttingDown"
      type="warn"
      text="已发送退出指令：MistakeBook 后端正在安全关闭数据库连接。你可以关闭此页面；需要时重新启动 MistakeBook.exe。"
    />

    <rizui_card title="服务信息" icon="fa-solid fa-circle-info" desc="数据目录定位基于 path.dirname(process.execPath)（开发模式为项目根目录），不使用 process.cwd()">
      <div v-if="info" class="info-grid">
        <div class="info-item">
          <span class="info-label">应用</span>
          <span class="info-value">{{ info.name }} v{{ info.version }}</span>
        </div>
        <div class="info-item">
          <span class="info-label">网页端地址</span>
          <span class="info-value">{{ webOrigin || `http://${info.host}:${info.port}` }}</span>
        </div>
        <div class="info-item">
          <span class="info-label">数据目录 data/</span>
          <span class="info-value">{{ info.data_dir }}</span>
        </div>
        <div class="info-item">
          <span class="info-label">数据库文件</span>
          <span class="info-value">{{ info.db_path }}</span>
        </div>
        <div class="info-item">
          <span class="info-label">备份目录</span>
          <span class="info-value">{{ info.backups_dir }}（保留 {{ info.backup_retention }} 份）</span>
        </div>
        <div class="info-item">
          <span class="info-label">启动时间</span>
          <span class="info-value">{{ formatDateTime(info.started_at) }}</span>
        </div>
      </div>
      <div v-else class="mb-muted">正在读取服务信息…</div>
    </rizui_card>

    <rizui_card
      title="备份快照（一键热备份）"
      icon="fa-solid fa-clock-rotate-left"
      desc="使用 SQLite VACUUM INTO 生成一致性快照；文件名 mistakes-UTC时间戳.db；按 backupRetention 自动保留最新快照。"
    >
      <div class="mb-row" style="margin-bottom: 12px; justify-content: space-between">
        <span class="mb-muted">共 {{ backups.length }} 份快照（保留上限 {{ retention }} 份）</span>
        <rizui_button
          text="立即热备份"
          l-icon="fa-solid fa-camera"
          primary
          :disabled="busy.backup"
          @click="createBackupNow"
        />
      </div>
      <div v-if="backups.length === 0" class="mb-empty">
        <i class="fa-solid fa-box-archive"></i>
        <strong>还没有备份快照</strong>
        <span>点击「立即热备份」生成第一份 VACUUM INTO 快照。</span>
      </div>
      <table v-else class="mb-table">
        <thead>
          <tr>
            <th>快照文件名</th>
            <th>大小</th>
            <th>生成时间</th>
            <th style="text-align: right">操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="backup in backups" :key="backup.filename">
            <td><code>{{ backup.filename }}</code></td>
            <td>{{ formatBytes(backup.size_bytes) }}</td>
            <td>{{ formatDateTime(backup.created_at) }}</td>
            <td style="text-align: right">
              <div class="mb-row" style="justify-content: flex-end">
                <rizui_button
                  text="下载"
                  l-icon="fa-solid fa-download"
                  @click="downloadBackup(backup)"
                />
                <rizui_button
                  text="恢复"
                  l-icon="fa-solid fa-rotate-left"
                  danger
                  @click="askRestore(backup)"
                />
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </rizui_card>

    <rizui_card
      title="维护工具"
      icon="fa-solid fa-screwdriver-wrench"
      desc="清理未被任何题目 / 留档 / 求助请求引用的 assets 资源；执行 VACUUM 回收空闲页并缩小单文件数据库。"
    >
      <div class="mb-row">
        <rizui_button
          text="清理孤立资源"
          l-icon="fa-solid fa-broom"
          :disabled="busy.gc"
          @click="runGc"
        />
        <rizui_button
          text="VACUUM 压缩数据库"
          l-icon="fa-solid fa-compress"
          :disabled="busy.vacuum"
          @click="runVacuum"
        />
        <span class="mb-muted">清理孤立资源会立即释放被回收站彻底删除题目遗留的 BLOB；VACUUM 需短暂独占数据库。</span>
      </div>
    </rizui_card>

    <rizui_dialog
      :show="confirmState.open"
      :title="confirmState.title"
      icon="fa-solid fa-triangle-exclamation"
      width="600px"
      @update:show="onConfirmShow"
    >
      <div class="dialog-message">{{ confirmState.message }}</div>
      <template #footer>
        <rizui_button text="取消" :disabled="confirmBusy" @click="closeConfirm" />
        <rizui_button
          :text="confirmState.confirmText"
          l-icon="fa-solid fa-check"
          :danger="confirmState.danger"
          :primary="!confirmState.danger"
          :disabled="confirmBusy"
          @click="runConfirm"
        />
      </template>
    </rizui_dialog>
  </div>
</template>
