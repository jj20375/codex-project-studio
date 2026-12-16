/** @file 由完整的 aspnet-astro-vue 藍圖產生純後端（aspnet-api）與純前端（astro-vue）藍圖：共用檔案直接複製、規範依分層過濾、宣告依實際檔案重建；各變體手寫的說明文件、套件設定與部署設定保留不動。另把共用部署腳本同步到手寫的 astro-nestjs。只讀寫 blueprints/ 底下的藍圖資料夾，加 --check 時只比對不寫入。 */
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** studio 專案根目錄。 */
const repoRoot = fileURLToPath(new URL('..', import.meta.url));
/** 來源（完整前後端）藍圖的資料夾名稱。 */
export const sourceBlueprint = 'aspnet-astro-vue';
/** 建置產物與相依套件，走訪藍圖資料夾時略過。 */
const skippedDirectories = new Set(['node_modules', 'bin', 'obj', 'dist', '.astro', 'TestResults']);
/** 由這個腳本產生的檔案；其餘不是複製來的檔案都屬於變體自己手寫。 */
const generatedFiles = ['architecture.blueprint.json', '.studio/conventions.json'];

/** 部署腳本：藍圖固定檔，每個藍圖的內容都相同，只能在來源藍圖修改。 */
const deployScripts = ['compose-lib', 'deploy', 'dc', 'backup', 'restore', 'ensure-shared-db', 'repair-after-wakeup', 'export-images']
  .flatMap(name => [`deploy/${name}.sh`, `deploy/${name}.ps1`]);
/** 所有含部署機制的藍圖共用的部署檔：腳本、共用 MariaDB、操作說明與拓撲範例（PostgreSQL、SQL Server 的共用資料庫設定隨資料庫模組，見 databaseFiles）。各藍圖的 deploy.conf、compose.yaml、nginx 設定與環境範本自己手寫。 */
export const deployShared = [...deployScripts, 'deploy/shared-db/compose.yaml', 'deploy/DEPLOY-FLOW.md', 'deploy/host/nginx-site.conf.example', 'deploy/iis/web.config', 'deploy/nginx/dev-proxy.conf.template', '.dockerignore'];
/** 各藍圖自己手寫的部署檔（不由來源覆蓋）。 */
/** 資料庫模組的檔案（方言實作以外）：部署設定、共用資料庫與本機開發的 compose，以及依資料庫啟動本機資料庫的腳本。 */
const databaseFiles = ['mariadb', 'postgresql', 'sqlserver'].flatMap(engine => [`deploy/modules/db-${engine}.conf`, `compose.${engine}.yaml`])
  .concat(['deploy/shared-db/compose.postgresql.yaml', 'deploy/shared-db/compose.sqlserver.yaml', 'scripts/db-up.mjs']);
const deployOwn = ['deploy/deploy.conf', 'deploy/compose.yaml', 'deploy/nginx/default.conf.template', 'deploy/.env.development.example', 'deploy/.env.demo.example', 'deploy/.env.production.example'];

/**
 * 手寫藍圖（不是由來源產生的變體）要從來源同步的共用檔；宣告與其他檔案仍由各藍圖自己維護。
 * astro-nestjs 的前端沒有子路徑支援，所以不取 IIS 與子路徑代理的範例。
 */
export const sharedTargets = {
  'astro-nestjs': deployShared.filter(path => path !== 'deploy/iis/web.config' && path !== 'deploy/nginx/dev-proxy.conf.template'),
};

/**
 * 變體設定。copy 為從來源複製的路徑（以 / 結尾代表整個資料夾）；own 為變體手寫、不可由來源覆蓋的檔案；
 * other 為變體沒有的程式資料夾，規範中只針對它們的規則會被移除；commands 為保留的檢查指令代號。
 */
export const variants = {
  'aspnet-api': {
    layer: 'backend',
    description: 'ASP.NET Core 10 Web API（EF Core，資料庫可選 MariaDB、PostgreSQL 或 SQL Server）：Controller、Service、Repository 分層，員工登入、角色權限、資料範圍與稽核紀錄；前端由另一個專案（例如 astro-vue 範本）呼叫',
    other: ['apps/web/', 'apps/media-server/'],
    commands: ['dotnet-build', 'dotnet-test', 'dotnet-format'],
    copy: ['apps/api/', '.editorconfig', '.gitattributes', '.gitignore', 'App.slnx', 'Directory.Build.props', 'global.json', 'dotnet-tools.json', 'scripts/run-with-env.mjs', '.studio/recipes/api-module/', ...databaseFiles, ...deployShared],
    own: ['package.json', 'package-lock.json', '.env.development-api.local.example', 'README.md', 'AGENTS.md', ...deployOwn],
  },
  'astro-vue': {
    layer: 'frontend',
    description: 'Astro + Vue 3 前端：呼叫 token 登入的後端 API（例如 aspnet-api 範本），附登入、帳號、角色權限與稽核管理畫面，並避免重複 UI',
    other: ['apps/api/', 'apps/media-server/'],
    commands: ['web-check'],
    copy: ['apps/web/', '.editorconfig', '.gitattributes', '.gitignore', 'package-lock.json', 'scripts/run-with-env.mjs', '.studio/recipes/ui-component/', 'deploy/nginx/locations/README.md', ...deployShared],
    own: ['package.json', '.env.development-web.local.example', 'README.md', 'AGENTS.md', ...deployOwn],
    verify: { setup: ['npm ci'] },
  },
};

/** 只存在完整前後端藍圖的能力模組（API、前端、檔案服務與部署設定缺一不可），不產生到單層變體。 */
export const fullStackModules = new Set(['controlled-files', 'chunked-upload', 'notifications', 'realtime', 'public-site']);

/**
 * 路徑是否符合複製清單。
 * @param input 相對路徑與複製清單。
 * @returns 符合時為 true。
 */
function copied({ path, copy }) {
  return copy.some(entry => (entry.endsWith('/') ? path.startsWith(entry) : path === entry));
}

/**
 * 列出資料夾內所有檔案的相對路徑（以 / 分隔），略過建置產物與相依套件。
 * @param directory 絕對路徑。
 * @returns 依字元順序排列的相對路徑；資料夾不存在時為空陣列。
 */
export async function listFiles(directory) {
  const result = [];
  const walk = async relative => {
    const entries = await readdir(join(directory, relative), { withFileTypes: true }).catch(error => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    for (const entry of entries) {
      if (entry.isDirectory() && skippedDirectories.has(entry.name)) continue;
      const path = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await walk(path);
      else result.push(path);
    }
  };
  await walk('');
  return result.sort();
}

/**
 * 依變體的分層過濾來源規範：移除只針對另一層的規則、分層、依賴邊界、檢查指令與 UI 檢查，必要檔案與固定檔只保留變體實際含有的。
 * @param input 來源規範、變體設定、變體名稱與變體含有的檔案。
 * @returns 變體的規範。
 */
export function filterConventions({ conventions, variant, name, files }) {
  const isOther = path => variant.other.some(prefix => path.startsWith(prefix));
  const touchesOther = include => [include ?? []].flat().some(isOther);
  const layers = Object.fromEntries(Object.entries(conventions.layers ?? {}).filter(([, layer]) => !touchesOther(layer.include)));
  const keep = rules => (rules ?? []).filter(rule => !touchesOther(rule.include));
  return {
    ...conventions,
    name,
    description: variant.description,
    layers,
    boundaries: (conventions.boundaries ?? []).filter(rule => rule.from in layers && rule.forbid.every(id => id in layers)),
    required: {
      directories: (conventions.required?.directories ?? []).filter(path => !isOther(path)),
      files: (conventions.required?.files ?? []).filter(path => files.has(path)),
    },
    naming: keep(conventions.naming),
    headers: keep(conventions.headers),
    content: keep(conventions.content),
    fixed: (conventions.fixed ?? []).filter(path => files.has(path)),
    commands: (conventions.commands ?? []).filter(command => variant.commands.includes(command.id)),
    adapters: Object.fromEntries(Object.entries(conventions.adapters ?? {}).filter(([, adapter]) => !touchesOther(adapter.include))),
  };
}

/**
 * 計算一個變體應有的內容：複製的檔案、產生的規範與宣告；手寫檔案只列出路徑，內容不由這裡決定。
 * @param input 變體名稱。
 * @returns 產生的檔案內容（路徑對應文字）與手寫檔案清單。
 */
export async function planVariant({ name }) {
  const variant = variants[name];
  const sourceRoot = join(repoRoot, 'blueprints', sourceBlueprint);
  const manifest = JSON.parse(await readFile(join(sourceRoot, 'architecture.blueprint.json'), 'utf8'));
  const sourcePaths = [...manifest.files, ...Object.values(manifest.modules ?? {}).flatMap(module => module.files)];
  const files = new Map();
  const fullStackFiles = new Set(Object.entries(manifest.modules ?? {}).filter(([id]) => fullStackModules.has(id)).flatMap(([, module]) => module.files));
  for (const path of sourcePaths.filter(path => copied({ path, copy: variant.copy }) && !fullStackFiles.has(path))) files.set(path, await readFile(join(sourceRoot, path), 'utf8'));
  const paths = new Set([...files.keys(), ...variant.own, ...generatedFiles]);
  const conventions = JSON.parse(await readFile(join(sourceRoot, '.studio/conventions.json'), 'utf8'));
  files.set('.studio/conventions.json', JSON.stringify(filterConventions({ conventions, variant, name, files: paths }), null, 2) + '\n');
  // 需要前後端與檔案服務一起運作的模組不放進單層變體：只拿到一半的檔案無法使用
  const modules = Object.fromEntries(Object.entries(manifest.modules ?? {})
    .filter(([id]) => !fullStackModules.has(id))
    .map(([id, module]) => [id, { version: module.version, files: module.files.filter(path => copied({ path, copy: variant.copy })) }])
    .filter(([, module]) => module.files.length > 0));
  const moduleFiles = new Set(Object.values(modules).flatMap(module => module.files));
  const variantManifest = {
    version: manifest.version,
    layers: [variant.layer],
    ...(manifest.baseline ? { baseline: manifest.baseline } : {}),
    ...(variant.verify ? { verify: variant.verify } : {}),
    files: [...paths].filter(path => path !== 'architecture.blueprint.json' && !moduleFiles.has(path)).sort(),
    modules,
  };
  files.set('architecture.blueprint.json', JSON.stringify(variantManifest, null, 2) + '\n');
  return { files, own: variant.own };
}

/**
 * 比對或寫入所有變體。寫入時會刪除變體中已不在來源的複製檔；手寫檔案缺少時只回報，不會自動產生。
 * @param input check 為 true 時只比對。
 * @returns differences 為與來源不一致（寫入時為已更新）的項目，missing 為缺少的手寫檔案；兩者皆空代表變體與來源一致。
 */
export async function syncVariants({ check = false } = {}) {
  const differences = [];
  const missing = [];
  for (const name of Object.keys(variants)) {
    const root = join(repoRoot, 'blueprints', name);
    const { files, own } = await planVariant({ name });
    const existing = await listFiles(root);
    for (const path of own) if (!existing.includes(path)) missing.push(`${name}：缺少手寫檔案 ${path}`);
    for (const path of existing) {
      if (files.has(path) || own.includes(path)) continue;
      differences.push(`${name}：${path} 已不在來源藍圖`);
      if (!check) await rm(join(root, path));
    }
    for (const [path, text] of files) {
      const current = await readFile(join(root, path), 'utf8').catch(() => undefined);
      if (current === text) continue;
      differences.push(`${name}：${path} ${current === undefined ? '尚未產生' : '與來源不同'}`);
      if (!check) {
        await mkdir(dirname(join(root, path)), { recursive: true });
        await writeFile(join(root, path), text);
      }
    }
  }
  for (const [name, paths] of Object.entries(sharedTargets)) {
    const root = join(repoRoot, 'blueprints', name);
    const manifest = JSON.parse(await readFile(join(root, 'architecture.blueprint.json'), 'utf8'));
    const declared = new Set([...manifest.files, ...Object.values(manifest.modules ?? {}).flatMap(module => module.files)]);
    for (const path of paths) {
      if (!declared.has(path)) missing.push(`${name}：architecture.blueprint.json 沒有列出共用檔 ${path}`);
      const text = await readFile(join(repoRoot, 'blueprints', sourceBlueprint, path), 'utf8');
      const current = await readFile(join(root, path), 'utf8').catch(() => undefined);
      if (current === text) continue;
      differences.push(`${name}：${path} ${current === undefined ? '尚未產生' : '與來源不同'}`);
      if (!check) {
        await mkdir(dirname(join(root, path)), { recursive: true });
        await writeFile(join(root, path), text);
      }
    }
  }
  return { differences, missing };
}

/** 命令列入口：比對或寫入所有變體並輸出結果；不使用頂層 await，讓測試以 CommonJS 載入這個模組時也能解析。 */
async function main() {
  const check = process.argv.includes('--check');
  const { differences, missing } = await syncVariants({ check });
  for (const line of [...differences, ...missing]) console.log(line);
  if (missing.length > 0 || (check && differences.length > 0)) {
    console.error(check ? '變體藍圖與來源不一致，請執行 npm run blueprints:sync' : '請先補上缺少的手寫檔案');
    process.exit(1);
  }
  console.log(differences.length === 0 ? '變體藍圖已是最新' : `已更新 ${differences.length} 項`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
