import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildServer, projectRoot, serverBundlePath } from './build-server.mjs';

const SEA_FUSE = 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2';
const SEA_RESOURCE_NAME = 'NODE_SEA_BLOB';

const webDistDir = path.join(projectRoot, 'web', 'dist');
const viteBin = path.join(projectRoot, 'node_modules', 'vite', 'bin', 'vite.js');
const postjectCli = path.join(projectRoot, 'node_modules', 'postject', 'dist', 'cli.js');
const schemaPath = path.join(projectRoot, 'server', 'src', 'db', 'schema.sql');
const skillPath = path.join(projectRoot, 'skills', 'mistake-book', 'SKILL.md');
const seaConfigPath = path.join(projectRoot, 'sea-config.json');
const buildDir = path.join(projectRoot, 'build');
const seaBlobPath = path.join(buildDir, 'sea-prep.blob');
const exePath = path.join(buildDir, 'MistakeBook.exe');

function toPosix(relativePath) {
  return relativePath.split(path.sep).join('/');
}

function walkFiles(baseDir, currentDir = baseDir, result = []) {
  for (const entry of readdirSync(currentDir, { withFileTypes: true })) {
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(baseDir, fullPath, result);
    } else if (entry.isFile()) {
      result.push(fullPath);
    }
  }
  return result;
}

function runChecked(label, command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd ?? projectRoot,
    stdio: 'inherit',
    env: { ...process.env, ...options.env },
  });
  if (result.error) {
    throw new Error(`${label} 启动失败：${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(`${label} 退出码 ${result.status ?? 'null'}（signal=${result.signal ?? 'null'}）`);
  }
}

function ensureWebDist(skipWebBuild) {
  if (!skipWebBuild) {
    if (!existsSync(viteBin)) {
      throw new Error('未找到 vite（node_modules/vite/bin/vite.js），请先执行 npm install');
    }
    runChecked('构建前端（vite build）', process.execPath, [
      viteBin,
      'build',
      '--config',
      'web/vite.config.ts',
    ]);
  }
  if (!existsSync(path.join(webDistDir, 'index.html'))) {
    throw new Error('web/dist/index.html 不存在：请执行 npm run build:web（或去掉 --skip-web）');
  }
}

function buildSeaConfig() {
  if (!existsSync(skillPath)) {
    throw new Error(`未找到技能文件：${skillPath}`);
  }
  if (!existsSync(schemaPath)) {
    throw new Error(`未找到 schema.sql：${schemaPath}`);
  }

  const webFiles = walkFiles(webDistDir).sort();
  const assets = {};
  for (const filePath of webFiles) {
    const relative = toPosix(path.relative(webDistDir, filePath));
    // app.ts 在 SEA 模式下按 `web/<relative>` 读取静态资源；SPA 回退使用 `web/index.html`
    assets[`web/${relative}`] = toPosix(path.relative(projectRoot, filePath));
  }
  // migrate.ts 在 SEA 模式下从 `db/schema.sql` 读取基线 schema
  assets['db/schema.sql'] = toPosix(path.relative(projectRoot, schemaPath));
  // skills.ts 启动时从 `skills/mistake-book/SKILL.md` 释放技能文件
  assets['skills/mistake-book/SKILL.md'] = toPosix(path.relative(projectRoot, skillPath));

  const config = {
    main: toPosix(path.relative(projectRoot, serverBundlePath)),
    output: toPosix(path.relative(projectRoot, seaBlobPath)),
    disableExperimentalSEAWarning: true,
    useSnapshot: false,
    useCodeCache: false,
    assets,
  };
  writeFileSync(seaConfigPath, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
  return { config, assetCount: Object.keys(assets).length, webFileCount: webFiles.length };
}

function buildSeaBlob() {
  rmSync(seaBlobPath, { force: true });
  // Node 24 使用 --experimental-sea-config（Node 26.9+ 提供 --build-sea；此处按本机锁定版本流程）
  runChecked('生成 SEA blob', process.execPath, ['--experimental-sea-config', seaConfigPath], {
    cwd: projectRoot,
  });
  if (!existsSync(seaBlobPath)) {
    throw new Error(`未生成 SEA blob：${seaBlobPath}`);
  }
  return statSync(seaBlobPath).size;
}

function injectExecutable() {
  if (process.platform !== 'win32') {
    throw new Error('build-exe.mjs 仅支持在 Windows 上构建 MistakeBook.exe（需复制 node.exe）');
  }
  if (!existsSync(postjectCli)) {
    throw new Error('未找到 postject：请执行 npm install（postject 已列在 devDependencies）');
  }
  rmSync(exePath, { force: true });
  copyFileSync(process.execPath, exePath);

  runChecked('注入 SEA blob（postject）', process.execPath, [
    postjectCli,
    exePath,
    SEA_RESOURCE_NAME,
    seaBlobPath,
    '--sentinel-fuse',
    SEA_FUSE,
    '--overwrite',
  ]);
  if (!existsSync(exePath)) {
    throw new Error(`postject 未生成可执行文件：${exePath}`);
  }
  return statSync(exePath).size;
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const skipWebBuild = args.has('--skip-web');

  console.log('[build-exe] 1/5 准备前端构建产物 web/dist …');
  ensureWebDist(skipWebBuild);

  console.log('[build-exe] 2/5 打包后端为单文件 build/server.cjs（esbuild）…');
  const serverResult = await buildServer();
  console.log(
    `          server.cjs：${(serverResult.sizeBytes / 1024).toFixed(1)} KB（warnings=${serverResult.warnings}）`,
  );

  console.log('[build-exe] 3/5 生成 sea-config.json（内嵌 web/* + db/schema.sql + skills/mistake-book/SKILL.md）…');
  const { assetCount, webFileCount } = buildSeaConfig();
  console.log(`          共 ${assetCount} 项资源（web 文件 ${webFileCount} 个）→ sea-config.json`);

  console.log('[build-exe] 4/5 运行 node --experimental-sea-config 生成 SEA blob …');
  const blobSize = buildSeaBlob();
  console.log(`          sea-prep.blob：${(blobSize / 1024).toFixed(1)} KB`);

  console.log('[build-exe] 5/5 复制 node.exe 并用 postject 注入 NODE_SEA_BLOB → build/MistakeBook.exe …');
  const exeSize = injectExecutable();
  mkdirSync(buildDir, { recursive: true });

  console.log('');
  console.log(`[build-exe] 完成：build/MistakeBook.exe（${(exeSize / 1024 / 1024).toFixed(1)} MB，单文件、免预装 Node.js）`);
  console.log(`[build-exe] 构建元数据：build/build-info.json`);
  writeFileSync(
    path.join(buildDir, 'build-info.json'),
    `${JSON.stringify(
      {
        builtAt: new Date().toISOString(),
        nodeVersion: process.version,
        platform: process.platform,
        seaMode: 'experimental-sea-config + postject (NODE_SEA_BLOB)',
        serverBundleBytes: serverResult.sizeBytes,
        seaBlobBytes: blobSize,
        executableBytes: exeSize,
        assetCount,
        webFileCount,
      },
      null,
      2,
    )}\n`,
    'utf8',
  );
  console.log('[build-exe] 下一步：npm run self-check（本地目录模拟移动硬盘运行自检；可传 --dir <目录>）');
}

main().catch((error) => {
  console.error('');
  console.error(`[build-exe] 失败：${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
