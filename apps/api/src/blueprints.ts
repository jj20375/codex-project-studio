/** @file 保存不可覆蓋的藍圖快照：發布前交由 runner 試建驗證，建案時從明列檔案展開專案並把所選能力的開發準則寫入 conventions.json。 */
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { link, mkdir, readFile, readdir, unlink, writeFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { catalog, catalogVersion, codeLayers, effectiveCatalog, resolveDataModel, scopeToBlueprint, type Capability, type CapabilityLevel, type ResolvedDataTable } from './capability-catalog';
import { config } from './config';
import { needsUsingSort, sortUsings } from './csharp-usings';
import { localFiles } from './local-files';
import { blueprintByteLimit, blueprintFileLimit, blueprintManifest, blueprintSchema, blueprintScopeProblem, blueprintVersionInput, conventionsPath, safeBlueprintPath, type BlueprintManifest } from './blueprint-validation';
import { rpc } from './runner';
import { findTemplate } from './templates';
import { identifier, parse } from './validation';

/** 寫入 conventions.json 的一項開發準則，來自所選能力的條文、驗證項目與標準資料表（沒有時省略）。 */
export type Guideline = Pick<Capability, 'id' | 'name' | 'rules' | 'verification'> & { dataModel?: ResolvedDataTable[] };
export interface BlueprintFile {
  /** 相對於專案或範本根目錄。 */ path: string;
  /** 原始文字，只有內部服務使用。 */ text: string;
}
export interface BlueprintRelease {
  /** 基礎骨架與模組的檔案宣告。 */ manifest: BlueprintManifest;
  /** 包含所有明列來源檔，不依賴發布後的主機資料。 */ files: BlueprintFile[];
  /** 發布當下的能力條文與必要、預設和選配設定。 */
  published: { items: Capability[]; catalogVersion: string; templateVersion: number };
  /** 完整內容的 SHA-256。 */ digest: string;
  /** 快照建立時間。 */ publishedAt: string;
}

/** 以完整內容綁定預覽及確認。 */
export function contentDigest(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

/** 不接受可在不同平台被判定為同一檔名的路徑，或將檔案當作資料夾。 */
export function checkBlueprintPaths(paths: string[]) {
  const seen = new Set<string>();
  const directories = new Map<string, string>();
  for (const path of [...paths].sort((left, right) => left.length - right.length)) {
    const normalized = path.toLowerCase();
    const parents = normalized.split('/').slice(0, -1);
    if (!safeBlueprintPath(path) || seen.has(normalized) || parents.some((_, index) => seen.has(parents.slice(0, index + 1).join('/')))) {
      throw new BadRequestException(`藍圖路徑無效或重複：${path}`);
    }
    const segments = path.split('/').slice(0, -1);
    for (const [index, prefix] of parents.entries()) {
      const key = parents.slice(0, index).concat(prefix).join('/');
      const directory = segments.slice(0, index + 1).join('/');
      if (directories.has(key) && directories.get(key) !== directory) throw new BadRequestException(`資料夾大小寫不一致：${directory}`);
      directories.set(key, directory);
    }
    seen.add(normalized);
  }
}

/** 供發布預覽與已發布版本列表使用，檔案內容不傳給瀏覽器；功能範本只在預覽時由試建結果補上。 @param release 藍圖內容。 @returns 版本摘要。 */
export function describeBlueprint(release: BlueprintRelease) {
  const { manifest, digest, publishedAt, published } = release;
  return {
    version: manifest.version, digest, publishedAt, files: manifest.files,
    modules: manifest.modules,
    ...published,
    defaults: published.items.filter(item => item.level !== 'optional').map(item => item.id),
  };
}

/** 是否為目前格式：舊格式（1.x，由 generators 與 rules 驗收）的發布檔沒有 conventions.json。 @param release 已發布或草稿的藍圖內容。 @returns 是否可用於建案與比較。 */
function isCurrentFormat(release: BlueprintRelease) {
  return Array.isArray(release.manifest?.files) && release.manifest.files.includes(conventionsPath);
}

/** 唯讀取得範本宣告與來源，排除樣式由主機檔案服務再次檢查。 */
export async function readBlueprintDraft(id: string): Promise<BlueprintRelease> {
  const template = await findTemplate(id);
  const input = { root: template.root, excludes: template.excludes };
  const [entry] = await localFiles<BlueprintFile[]>({ method: 'blueprintRead', input: { ...input, paths: [blueprintManifest] } });
  let value: unknown;
  try { value = JSON.parse(entry.text); }
  catch { throw new BadRequestException('architecture.blueprint.json 不是有效的 JSON'); }
  const manifest = parse({ schema: blueprintSchema, value });
  const modules = Object.entries(manifest.modules);
  if (modules.some(([key]) => !catalog.some(item => item.id === key && ['modules', 'database', 'topology', 'delivery'].includes(item.group)))) {
    throw new BadRequestException('藍圖模組須使用能力目錄中的模組、資料庫、部署或交付代號');
  }
  const scopeProblem = blueprintScopeProblem(manifest);
  if (scopeProblem) throw new BadRequestException(scopeProblem);
  const paths = [...manifest.files, ...modules.flatMap(([, module]) => module.files)];
  checkBlueprintPaths(paths);
  if (paths.length > blueprintFileLimit) throw new BadRequestException(`藍圖最多可含 ${blueprintFileLimit} 個來源檔`);
  const files = await localFiles<BlueprintFile[]>({ method: 'blueprintRead', input: { ...input, paths: [...paths, blueprintManifest] } });
  const last = files.pop();
  if (last?.text !== entry.text) throw new ConflictException('藍圖宣告已變更，請重新預覽');
  checkConventions({ text: files.find(file => file.path === conventionsPath)?.text, version: manifest.version });
  const published = { items: publishedItems({ manifest, levels: template.capabilities }), catalogVersion, templateVersion: template.version };
  return { manifest, files, published, digest: contentDigest({ manifest, files, published }), publishedAt: new Date().toISOString() };
}

/**
 * 發布時的能力清單：套用範本覆寫後，再依藍圖內容調整（內建能力一律必要、附程式的能力標為可建立、缺少的分層專屬能力不提供）。
 * 內建能力即使範本設為不提供也會保留，因為骨架本來就含有它的程式。
 * @param input 已驗證的藍圖宣告與範本的能力覆寫。
 * @returns 依目錄順序的能力。
 */
export function publishedItems({ manifest, levels = {} }: { manifest: BlueprintManifest; levels?: Record<string, CapabilityLevel> }): Capability[] {
  const baseline = manifest.baseline ?? [];
  const items = effectiveCatalog({ ...levels, ...Object.fromEntries(baseline.map(id => [id, 'required' as const])) });
  return scopeToBlueprint({ items, baseline, modules: Object.keys(manifest.modules), layers: manifest.layers ?? codeLayers });
}

/** conventions.json 必須是 JSON 物件，且 version 與藍圖版本一致，才不會讓專案內的規範版本與藍圖版本各說各話。 @param input 檔案文字與藍圖版本。 */
function checkConventions({ text, version }: { text: string | undefined; version: string }) {
  let value: unknown;
  try { value = JSON.parse(text ?? ''); }
  catch { throw new BadRequestException('conventions.json 不是有效的 JSON 物件'); }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new BadRequestException('conventions.json 不是有效的 JSON 物件');
  if ((value as { version?: unknown }).version !== version) throw new BadRequestException('conventions.json 的 version 必須等於藍圖版本');
}

/** 把藍圖內容的專案代號佔位符換成實際值：{{projectName}} 為 kebab-case 代號，{{projectName.pascal}} 為 PascalCase（供 C# 命名空間等需要識別字的地方），{{projectName.snake}} 為 snake_case（供資料庫與資料庫帳號名稱）。建案、升級與試建共用，確保三者展開結果一致。 @param input 檔案內容與已驗證的 kebab-case 專案代號。 @returns 展開後的內容。 */
export function expandProjectName({ text, name }: { text: string; name: string }): string {
  const pascal = name.split('-').map(part => part.charAt(0).toUpperCase() + part.slice(1)).join('');
  return text.replaceAll('{{projectName.pascal}}', pascal).replaceAll('{{projectName.snake}}', name.replaceAll('-', '_')).replaceAll('{{projectName}}', name);
}

/** 發布前試建展開專案代號用的示範代號。 */
const verifyProjectName = 'acme-portal';

/** 展開單一檔案：換掉專案代號佔位符；C# 檔案若在 using 行用到專案命名空間，展開後依 dotnet format 的規則重新排序 using（專案命名空間與 Microsoft、Xunit 等相比的先後取決於專案名稱，藍圖原始碼無法預先排好）。建案、升級與試建共用。 @param input 檔案路徑、展開前文字與專案代號。 @returns 展開後的文字。 */
export function expandProjectFile({ path, text, name }: { path: string; text: string; name: string }): string {
  const expanded = expandProjectName({ text, name });
  return needsUsingSort({ path, text }) ? sortUsings(expanded) : expanded;
}

/** 試建的單項檢查結果，由 runner 回報。 */
export interface BlueprintCheck {
  /** 指令代號。 */ id: string;
  /** 顯示名稱。 */ name: string;
  /** passed、failed、unavailable（執行環境沒有所需程式）或 skipped。 */ status: 'passed' | 'failed' | 'unavailable' | 'skipped';
  /** 花費時間（毫秒）。 */ durationMs: number;
  /** 未通過時的說明。 */ detail: string;
}

/** 發布前試建：把基礎骨架與所有模組的來源檔交給 runner 在暫存資料夾完整建置（含 studio 驗證與範本檢查），commands 為 true 時再於沙盒內安裝相依套件並執行規範的檢查指令（建置、測試、型別檢查）；任何失敗都不可發布。 @param input 藍圖草稿或已發布內容，以及是否執行檢查指令。 @returns 試建得到的功能範本與檢查結果。 */
export async function verifyRelease({ release, commands }: { release: BlueprintRelease; commands: boolean }) {
  const source = new Map(release.files.map(file => [file.path, file.text]));
  const paths = [...new Set([...release.manifest.files, ...Object.values(release.manifest.modules).flatMap(module => module.files)])];
  const files = paths.map(path => {
    const text = source.get(path);
    if (text === undefined) throw new BadRequestException('藍圖缺少宣告的來源檔，請重新預覽');
    // 試建時以固定的示範代號展開專案代號佔位符，與建案時的展開一致；否則內容含此佔位符的規範（例如 name）會誤判為不合法。
    // 代號刻意以 a 開頭：命名空間排在 Microsoft、Xunit 等所有套件之前，using 順序最容易出錯，試建的格式檢查才能抓到
    return { path, text: expandProjectFile({ path, text, name: verifyProjectName }) };
  });
  try {
    return await rpc<{ recipes: Array<{ id: string; name: string; description: string }>; checks: BlueprintCheck[] }>({
      method: 'runner/verifyBlueprint', params: { files, commands, setup: release.manifest.verify?.setup ?? [] },
    });
  } catch (error) {
    throw new BadRequestException(error instanceof Error ? error.message : '藍圖建置失敗，請確認藍圖內容');
  }
}

/** 完整試建通過的時效（毫秒）：期間內以相同內容發布不重跑檢查指令。 */
const verifiedTtlMs = 6 * 60 * 60_000;
/** 完整試建通過的草稿：鍵為「範本識別碼:內容雜湊」，值為通過時間；只存在記憶體，API 重啟後發布會重新完整試建。 */
const verifiedDrafts = new Map<string, number>();

/** 預覽草稿：讀取範本資料夾、完整試建（含檢查指令）並回傳版本摘要、可用的功能範本與檢查結果；不寫入任何資料，通過時記下內容雜湊供發布使用。 @param id 範本識別碼。 @returns 版本摘要、功能範本清單與檢查結果。 */
export async function previewBlueprint(id: string) {
  const release = await readBlueprintDraft(id);
  const { recipes, checks } = await verifyRelease({ release, commands: true });
  verifiedDrafts.set(`${id}:${release.digest}`, Date.now());
  return { ...describeBlueprint(release), recipes: recipes.map(({ id, name, description }) => ({ id, name, description })), checks: checks ?? [] };
}

/** 範本已發布藍圖版本的保存位置；刪除範本時一併移除。 @param id 範本識別碼（已驗證為 UUID）。 @returns 資料夾絕對路徑。 */
export function releasesDirectory(id: string) { return resolve(config.DATA_DIR, 'blueprints', id); }

/** 僅保存使用者預覽過的內容，並拒絕覆蓋已發布的版本編號；發布前一定再試建一次。 */
export async function publishBlueprint({ id, digest }: { id: string; digest: string }) {
  const release = await readBlueprintDraft(id);
  if (release.digest !== digest) throw new ConflictException('藍圖內容已變更，請重新預覽後發布');
  // 同一份內容剛完整試建通過時只重跑結構檢查（數秒），否則（例如 API 重啟過）重新完整試建
  const verifiedAt = verifiedDrafts.get(`${id}:${digest}`);
  await verifyRelease({ release, commands: verifiedAt === undefined || Date.now() - verifiedAt > verifiedTtlMs });
  const directory = releasesDirectory(id);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const temporary = resolve(directory, randomUUID() + '.tmp');
  try {
    await writeFile(temporary, JSON.stringify(release), { flag: 'wx', mode: 0o600 });
    await link(temporary, resolve(directory, release.manifest.version + '.json'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new ConflictException('此藍圖版本已發布，請調整版本編號');
    throw error;
  } finally { await unlink(temporary).catch(() => undefined); }
  return describeBlueprint(release);
}

/** 載入固定版本，呼叫端須先驗證範本 ID 及版本。 */
export async function loadBlueprint({ id, version }: { id: string; version: string }): Promise<BlueprintRelease> {
  parse({ schema: identifier, value: id });
  parse({ schema: blueprintVersionInput, value: version });
  try { return JSON.parse(await readFile(resolve(releasesDirectory(id), version + '.json'), 'utf8')); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new NotFoundException('找不到此藍圖版本');
    throw error;
  }
}

/** 列出已發布的版本，供建案及比較使用；舊格式的發布檔不相容，略過不列出。 */
export async function listBlueprints(id: string) {
  await findTemplate(id);
  const names = await readdir(releasesDirectory(id)).catch(error => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  });
  const releases = [];
  for (const name of names.filter(name => /^\d+\.\d+\.\d+\.json$/.test(name))) {
    const release = await loadBlueprint({ id, version: name.slice(0, -5) });
    if (isCurrentFormat(release)) releases.push(describeBlueprint(release));
  }
  return releases.sort((a, b) => b.version.localeCompare(a.version, 'en', { numeric: true }));
}

/** 最新的可用藍圖版本：只讀發布資料夾的檔名，由新到舊逐一確認格式（舊格式略過），通常只讀取最新的一份；沒有任何可用版本時為 null。 @param id 範本識別碼。 @returns 版本編號或 null。 */
export async function latestBlueprintVersion(id: string): Promise<string | null> {
  const names = await readdir(releasesDirectory(id)).catch(error => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  });
  const versions = names.filter(name => /^\d+\.\d+\.\d+\.json$/.test(name)).map(name => name.slice(0, -5))
    .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
  for (const version of versions) {
    if (await isCurrentRelease({ id, version })) return version;
  }
  return null;
}

/** 發布檔是否為目前格式的快取：版本發布後內容不可變，以檔案路徑與（修改時間、大小）為鍵；側邊欄每分鐘輪詢時只需 stat，不必每次完整讀取並解析整份藍圖。 */
const formatCache = new Map<string, { stamp: string; current: boolean }>();

/** 發布檔是否為目前格式；檔案不見了視為否。 @param input 範本識別碼與版本。 @returns 是否為目前格式。 */
async function isCurrentRelease({ id, version }: { id: string; version: string }): Promise<boolean> {
  parse({ schema: identifier, value: id });
  parse({ schema: blueprintVersionInput, value: version });
  const file = resolve(releasesDirectory(id), version + '.json');
  let info;
  try { info = await stat(file); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
  const stamp = `${info.mtimeMs}:${info.size}`;
  const hit = formatCache.get(file);
  if (hit?.stamp === stamp) return hit.current;
  const current = isCurrentFormat(await loadBlueprint({ id, version }));
  formatCache.set(file, { stamp, current });
  return current;
}

/** 把所選能力的開發準則寫入 conventions.json 的 guidelines，其餘欄位保持不變。 @param input conventions.json 文字與要寫入的準則。 @returns 以換行結尾、縮排兩格的 JSON 文字。 */
export function injectGuidelines({ text, guidelines }: { text: string; guidelines: Guideline[] }) {
  let value: unknown;
  try { value = JSON.parse(text); }
  catch { throw new BadRequestException('conventions.json 不是有效的 JSON 物件'); }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new BadRequestException('conventions.json 不是有效的 JSON 物件');
  return JSON.stringify({ ...value, guidelines }, null, 2) + '\n';
}

/** 基於使用者選擇展開確定的檔案清單；規範以 conventions.json 隨專案保存，建案後由 studio 同步到 AGENTS.md。 @param input 藍圖、專案代號與使用者選擇的能力。 @returns 檔案清單、採用的模組與清單指紋。 */
export function renderBlueprint({ release, name, capabilities }: {
  release: BlueprintRelease; name: string; capabilities: string[]; templateId: string; catalogVersion: string; templateVersion: number;
}) {
  if (!isCurrentFormat(release)) throw new BadRequestException('此藍圖版本使用舊格式，無法建立或比較專案，請改用較新的版本');
  const modules = capabilities.flatMap(id => {
    const module = release.manifest.modules[id];
    return module ? [{ id, ...module }] : [];
  });
  const paths = [...release.manifest.files, ...modules.flatMap(module => module.files)];
  const source = new Map(release.files.map(file => [file.path, file.text]));
  /** 標準資料表依最終組合展開（例如啟用多組織時加上 tenant_id），舊發布檔的能力沒有 dataModel 時不寫入。 */
  const dataModel = resolveDataModel({ items: release.published.items, selected: capabilities });
  const guidelines = release.published.items.filter(item => capabilities.includes(item.id))
    .map(({ id, name, rules, verification }) => {
      const tables = dataModel.get(id);
      return tables ? { id, name, rules, verification, dataModel: tables } : { id, name, rules, verification };
    });
  const files = paths.map(path => {
    const text = expandProjectFile({ path, text: source.get(path)!, name });
    return { path, text: path === conventionsPath ? injectGuidelines({ text, guidelines }) : text };
  });
  enforceSize(files);
  return { files, modules: modules.map(({ id, version }) => ({ id, version })), digest: contentDigest(files) };
}

/** 確保展開參數後的檔案仍符合寫入上限。 */
function enforceSize(files: BlueprintFile[]) {
  const bytes = files.reduce((sum, file) => sum + Buffer.byteLength(file.text), 0);
  if (bytes > blueprintByteLimit || Buffer.byteLength(JSON.stringify(files)) > blueprintByteLimit * 2) {
    throw new BadRequestException('展開後的檔案超過藍圖容量上限');
  }
}
