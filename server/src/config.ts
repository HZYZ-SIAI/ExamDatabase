import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { BACKUPS_DIRNAME, CONFIG_FILENAME, DB_FILENAME, resolveDataDir } from './paths.ts';
import { isRecord } from './util/validate.ts';

export interface AppConfig {
  port: number;
  host: string;
  mcpToken: string;
  backupRetention: number;
  autoOpenBrowser: boolean;
}

export interface RuntimeConfig extends AppConfig {
  dataDir: string;
  dbPath: string;
  backupsDir: string;
  configPath: string;
}

export interface LoadConfigOptions {
  dataDir?: string;
  env?: NodeJS.ProcessEnv;
}

export const DEFAULT_CONFIG: AppConfig = {
  port: 3210,
  host: '127.0.0.1',
  mcpToken: '',
  backupRetention: 20,
  autoOpenBrowser: true,
};

export function generateMcpToken(): string {
  return randomBytes(32).toString('base64url');
}

function parsePort(value: unknown, source: string): number {
  const numeric = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value.trim()) : Number.NaN;
  if (!Number.isInteger(numeric) || numeric < 1 || numeric > 65535) {
    throw new Error(`${source}（port）必须是 1–65535 的整数，收到：${String(value)}`);
  }
  return numeric;
}

function parseRetention(value: unknown, source: string): number {
  const numeric = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value.trim()) : Number.NaN;
  if (!Number.isInteger(numeric) || numeric < 1) {
    throw new Error(`${source}（backupRetention）必须是 >= 1 的整数，收到：${String(value)}`);
  }
  return numeric;
}

function parseHost(value: unknown, source: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${source}（host）必须是非空字符串，收到：${String(value)}`);
  }
  return value.trim();
}

function parseToken(value: unknown, source: string): string {
  if (typeof value !== 'string' || value.trim() === '' || /\s/.test(value.trim())) {
    throw new Error(`${source}（mcpToken）必须是不含空白字符的非空字符串`);
  }
  return value.trim();
}

function parseBoolean(value: unknown, source: string): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
    if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
  }
  throw new Error(`${source}（autoOpenBrowser）必须是布尔值（1/true/yes/on 或 0/false/no/off），收到：${String(value)}`);
}

function pickDefined(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

function readConfigFile(configPath: string): { data: Record<string, unknown>; exists: boolean } {
  if (!existsSync(configPath)) return { data: {}, exists: false };
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(configPath, 'utf8'));
  } catch (error) {
    throw new Error(
      `无法解析配置文件 ${configPath}：${error instanceof Error ? error.message : String(error)}。请修复或删除该文件后重试`,
    );
  }
  if (!isRecord(parsed)) {
    throw new Error(`配置文件 ${configPath} 的顶层必须是 JSON 对象`);
  }
  return { data: parsed, exists: true };
}

function writeConfigFileAtomic(configPath: string, config: AppConfig): void {
  const tempPath = `${configPath}.${process.pid}.tmp`;
  writeFileSync(tempPath, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
  renameSync(tempPath, configPath);
}

/**
 * 读取 / 初始化 data/config.json，并合并环境变量。
 * 优先级：环境变量 > data/config.json > 默认值。
 */
export function loadRuntimeConfig(options: LoadConfigOptions = {}): RuntimeConfig {
  const env = options.env ?? process.env;
  const dataDir = options.dataDir ?? resolveDataDir();
  mkdirSync(dataDir, { recursive: true });

  const configPath = path.join(dataDir, CONFIG_FILENAME);
  const { data: fileData, exists } = readConfigFile(configPath);

  const base: AppConfig = {
    port: fileData.port === undefined ? DEFAULT_CONFIG.port : parsePort(fileData.port, `config.json 字段`),
    host: fileData.host === undefined ? DEFAULT_CONFIG.host : parseHost(fileData.host, `config.json 字段`),
    mcpToken: '',
    backupRetention:
      fileData.backupRetention === undefined
        ? DEFAULT_CONFIG.backupRetention
        : parseRetention(fileData.backupRetention, `config.json 字段`),
    autoOpenBrowser:
      fileData.autoOpenBrowser === undefined
        ? DEFAULT_CONFIG.autoOpenBrowser
        : parseBoolean(fileData.autoOpenBrowser, `config.json 字段`),
  };

  let shouldPersist = !exists;

  // token：config.json 缺失或为空时自动生成；只在需要时写回文件
  const rawFileToken = fileData.mcpToken;
  if (rawFileToken === undefined || rawFileToken === null || rawFileToken === '') {
    base.mcpToken = generateMcpToken();
    shouldPersist = true;
  } else {
    base.mcpToken = parseToken(rawFileToken, 'config.json 字段');
  }

  if (shouldPersist) {
    writeConfigFileAtomic(configPath, base);
  }

  // 环境变量覆盖
  const envPort = pickDefined(env.MISTAKEBOOK_PORT);
  const envHost = pickDefined(env.MISTAKEBOOK_HOST);
  const envToken = pickDefined(env.MISTAKEBOOK_MCP_TOKEN);
  const envRetention = pickDefined(env.MISTAKEBOOK_BACKUP_RETENTION);
  const envAutoOpen = pickDefined(env.MISTAKEBOOK_AUTO_OPEN_BROWSER);

  const resolved: AppConfig = {
    port: envPort === undefined ? base.port : parsePort(envPort, '环境变量 MISTAKEBOOK_PORT'),
    host: envHost === undefined ? base.host : parseHost(envHost, '环境变量 MISTAKEBOOK_HOST'),
    mcpToken: envToken === undefined ? base.mcpToken : parseToken(envToken, '环境变量 MISTAKEBOOK_MCP_TOKEN'),
    backupRetention:
      envRetention === undefined
        ? base.backupRetention
        : parseRetention(envRetention, '环境变量 MISTAKEBOOK_BACKUP_RETENTION'),
    autoOpenBrowser:
      envAutoOpen === undefined
        ? base.autoOpenBrowser
        : parseBoolean(envAutoOpen, '环境变量 MISTAKEBOOK_AUTO_OPEN_BROWSER'),
  };

  const backupsDir = path.join(dataDir, BACKUPS_DIRNAME);
  mkdirSync(backupsDir, { recursive: true });

  return {
    ...resolved,
    dataDir,
    dbPath: path.join(dataDir, DB_FILENAME),
    backupsDir,
    configPath,
  };
}
