import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { loadRuntimeConfig } from '../src/config.ts';

const tempDirs: string[] = [];

after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

function makeDataDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'mistakebook-config-'));
  tempDirs.push(dir);
  return dir;
}

test('首次加载配置：生成默认 config.json 与随机 mcpToken，并创建 backups 目录', () => {
  const dataDir = makeDataDir();
  const config = loadRuntimeConfig({ dataDir, env: {} });

  assert.equal(config.port, 3210);
  assert.equal(config.host, '127.0.0.1');
  assert.equal(config.backupRetention, 20);
  assert.equal(config.autoOpenBrowser, true);
  assert.ok(config.mcpToken.length >= 40, 'mcpToken 应为高强度随机串');
  assert.equal(config.dataDir, dataDir);
  assert.equal(config.dbPath, path.join(dataDir, 'mistakes.db'));
  assert.equal(config.backupsDir, path.join(dataDir, 'backups'));
  assert.equal(config.configPath, path.join(dataDir, 'config.json'));
  assert.ok(existsSync(path.join(dataDir, 'backups')));

  const persisted = JSON.parse(readFileSync(config.configPath, 'utf8')) as Record<string, unknown>;
  assert.equal(persisted.port, 3210);
  assert.equal(persisted.mcpToken, config.mcpToken);
  assert.equal(persisted.backupRetention, 20);
  assert.equal(persisted.autoOpenBrowser, true);
});

test('环境变量覆盖 config.json；config.json 缺失字段会被补全', () => {
  const dataDir = makeDataDir();
  const configPath = path.join(dataDir, 'config.json');
  writeFileSync(
    configPath,
    JSON.stringify({
      port: 4000,
      host: '127.0.0.1',
      mcpToken: 'file-token-abc',
      backupRetention: 5,
      autoOpenBrowser: false,
    }),
    'utf8',
  );

  const overridden = loadRuntimeConfig({
    dataDir,
    env: {
      MISTAKEBOOK_PORT: '4321',
      MISTAKEBOOK_MCP_TOKEN: 'env-token-xyz',
      MISTAKEBOOK_BACKUP_RETENTION: '9',
      MISTAKEBOOK_AUTO_OPEN_BROWSER: 'true',
      MISTAKEBOOK_HOST: 'localhost',
    },
  });
  assert.equal(overridden.port, 4321);
  assert.equal(overridden.host, 'localhost');
  assert.equal(overridden.mcpToken, 'env-token-xyz');
  assert.equal(overridden.backupRetention, 9);
  assert.equal(overridden.autoOpenBrowser, true);

  // 环境变量不写回文件
  const onDisk = JSON.parse(readFileSync(configPath, 'utf8')) as Record<string, unknown>;
  assert.equal(onDisk.port, 4000);
  assert.equal(onDisk.mcpToken, 'file-token-abc');

  // 缺失 mcpToken 时自动生成并写回
  writeFileSync(configPath, JSON.stringify({ port: 4000 }), 'utf8');
  const filled = loadRuntimeConfig({ dataDir, env: {} });
  assert.equal(filled.port, 4000);
  assert.equal(filled.host, '127.0.0.1');
  assert.equal(filled.backupRetention, 20);
  assert.equal(filled.autoOpenBrowser, true);
  assert.ok(filled.mcpToken.length >= 40);
  const persisted = JSON.parse(readFileSync(configPath, 'utf8')) as Record<string, unknown>;
  assert.equal(persisted.mcpToken, filled.mcpToken);
});

test('配置非法时抛出含字段信息的错误', () => {
  const dataDir = makeDataDir();
  const configPath = path.join(dataDir, 'config.json');

  writeFileSync(configPath, JSON.stringify({ port: 99999 }), 'utf8');
  assert.throws(() => loadRuntimeConfig({ dataDir, env: {} }), /port.*1–65535/);

  writeFileSync(configPath, JSON.stringify({ backupRetention: 0 }), 'utf8');
  assert.throws(() => loadRuntimeConfig({ dataDir, env: {} }), /backupRetention/);

  writeFileSync(configPath, JSON.stringify({ autoOpenBrowser: 'maybe' }), 'utf8');
  assert.throws(() => loadRuntimeConfig({ dataDir, env: {} }), /autoOpenBrowser/);

  writeFileSync(configPath, JSON.stringify({ mcpToken: 'has space' }), 'utf8');
  assert.throws(() => loadRuntimeConfig({ dataDir, env: {} }), /mcpToken/);

  writeFileSync(configPath, '{ not json', 'utf8');
  assert.throws(() => loadRuntimeConfig({ dataDir, env: {} }), /无法解析配置文件/);

  writeFileSync(configPath, JSON.stringify({ port: 3210 }), 'utf8');
  assert.throws(
    () => loadRuntimeConfig({ dataDir, env: { MISTAKEBOOK_PORT: 'abc' } }),
    /MISTAKEBOOK_PORT/,
  );
  assert.throws(
    () => loadRuntimeConfig({ dataDir, env: { MISTAKEBOOK_AUTO_OPEN_BROWSER: 'sometimes' } }),
    /MISTAKEBOOK_AUTO_OPEN_BROWSER/,
  );
});
