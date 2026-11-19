/** @file 保存不可覆蓋的藍圖快照，並從明列檔案產生專案及功能清單。 */
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { link, mkdir, readFile, readdir, unlink, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { catalog, catalogVersion, effectiveCatalog, type Capability } from './capability-catalog';
import { config } from './config';
import { localFiles } from './local-files';
import { blueprintByteLimit, blueprintLock, blueprintManifest, blueprintSchema, blueprintVersionInput, safeBlueprintPath, type BlueprintManifest } from './blueprint-validation';
import { findTemplate } from './templates';
import { identifier, parse } from './validation';

export interface BlueprintFile {
  /** 相對於專案或範本根目錄。 */ path: string;
  /** 原始文字，只有內部服務使用。 */ text: string;
}
export interface BlueprintRelease {
  /** 驗收、模組及產生器規格。 */ manifest: BlueprintManifest;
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

/** 供發布預覽使用，檔案內容不傳給瀏覽器。 */
export function describeBlueprint(release: BlueprintRelease) {
  const { manifest, digest, publishedAt, published } = release;
  return {
    version: manifest.version, digest, publishedAt, files: manifest.files,
    modules: manifest.modules,
    generators: manifest.generators.map(({ id, label, files }) => ({ id, label, sources: [...new Set(files.map(file => file.source))] })),
    exceptions: manifest.exceptions,
    ...published,
    defaults: published.items.filter(item => item.level !== 'optional').map(item => item.id),
  };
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
  if (manifest.rules.fixedFiles.some(path => !manifest.files.includes(path))) {
    throw new BadRequestException('固定設定檔必須列在基礎骨架中');
  }
  if (manifest.rules.directories.some(directory => !manifest.files.some(path => path.startsWith(directory + '/')))) {
    throw new BadRequestException('必要資料夾至少要有一個基礎骨架檔案');
  }
  const modules = Object.entries(manifest.modules);
  if (modules.some(([key]) => !catalog.some(item => item.id === key && ['modules', 'topology', 'delivery'].includes(item.group)))) {
    throw new BadRequestException('藍圖模組須使用能力目錄中的模組、部署或交付代號');
  }
  if (new Set(manifest.generators.map(generator => generator.id)).size !== manifest.generators.length) {
    throw new BadRequestException('功能產生器代號不可重複');
  }
  const blueprintPaths = [...manifest.files, ...modules.flatMap(([, module]) => module.files)];
  checkBlueprintPaths(blueprintPaths);
  const paths = [...new Set([...blueprintPaths, ...manifest.generators.flatMap(generator => generator.files.map(file => file.source))])];
  if (paths.length > 199) throw new BadRequestException('藍圖最多可含 199 個來源檔');
  const files = await localFiles<BlueprintFile[]>({ method: 'blueprintRead', input: { ...input, paths: [...paths, blueprintManifest] } });
  const last = files.pop();
  if (last?.text !== entry.text) throw new ConflictException('藍圖宣告已變更，請重新預覽');
  const published = { items: effectiveCatalog(template.capabilities), catalogVersion, templateVersion: template.version };
  return { manifest, files, published, digest: contentDigest({ manifest, files, published }), publishedAt: new Date().toISOString() };
}

function releasesDirectory(id: string) { return resolve(config.DATA_DIR, 'blueprints', id); }

/** 僅保存使用者預覽過的內容，並拒絕覆蓋已發布的版本編號。 */
export async function publishBlueprint({ id, digest }: { id: string; digest: string }) {
  const release = await readBlueprintDraft(id);
  if (release.digest !== digest) throw new ConflictException('藍圖內容已變更，請重新預覽後發布');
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

/** 列出已發布的版本，供建案及比較使用。 */
export async function listBlueprints(id: string) {
  await findTemplate(id);
  const names = await readdir(releasesDirectory(id)).catch(error => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  });
  const releases = [];
  for (const name of names.filter(name => /^\d+\.\d+\.\d+\.json$/.test(name))) {
    releases.push(describeBlueprint(await loadBlueprint({ id, version: name.slice(0, -5) })));
  }
  return releases.sort((a, b) => b.version.localeCompare(a.version, 'en', { numeric: true }));
}

/** 基於使用者選擇展開確定的檔案清單，並保留規範與能力來源供匯出後查閱。 */
export function renderBlueprint({ release, name, capabilities, templateId, catalogVersion, templateVersion }: {
  release: BlueprintRelease; name: string; capabilities: string[]; templateId: string; catalogVersion: string; templateVersion: number;
}) {
  const modules = capabilities.flatMap(id => {
    const module = release.manifest.modules[id];
    return module ? [{ id, ...module }] : [];
  });
  const paths = [...release.manifest.files, ...modules.flatMap(module => module.files)];
  const source = new Map(release.files.map(file => [file.path, file.text]));
  const files = paths.map(path => ({ path, text: source.get(path)!.replaceAll('{{projectName}}', name) }));
  const lock = {
    templateId, name, version: release.manifest.version, digest: release.digest, catalogVersion, templateVersion, capabilities,
    modules: modules.map(({ id, version }) => ({ id, version })),
    exceptions: release.manifest.exceptions,
    rules: release.published.items.filter(item => capabilities.includes(item.id))
      .map(({ id, name, rules, verification }) => ({ id, name, rules, verification })),
  };
  files.push({ path: blueprintLock, text: JSON.stringify(lock, null, 2) + '\n' });
  enforceSize(files);
  return { files, lock, digest: contentDigest(files) };
}

/** 確保展開參數後的檔案仍符合寫入上限。 */
function enforceSize(files: BlueprintFile[]) {
  const bytes = files.reduce((sum, file) => sum + Buffer.byteLength(file.text), 0);
  if (bytes > blueprintByteLimit || Buffer.byteLength(JSON.stringify(files)) > 1_900_000) {
    throw new BadRequestException('展開後的檔案超過藍圖容量上限');
  }
}

/** 產生功能的檔案清單，目的路徑與內容由同一個名稱展開。 */
export function renderBlueprintFeature({ release, generator, name, projectName }: {
  release: BlueprintRelease; generator: string; name: string; projectName: string;
}) {
  const selected = release.manifest.generators.find(row => row.id === generator);
  if (!selected) throw new NotFoundException('找不到此功能產生器');
  const pascalName = name.split('-').map(part => part[0].toUpperCase() + part.slice(1)).join('');
  const render = (text: string) => text.replaceAll('{{featureName}}', name).replaceAll('{{FeatureName}}', pascalName);
  const source = new Map(release.files.map(file => [file.path, file.text]));
  const files = selected.files.map(file => ({
    path: render(file.target),
    text: render(source.get(file.source)!).replaceAll('{{projectName}}', projectName),
  }));
  checkBlueprintPaths(files.map(file => file.path));
  if (files.some(file => [blueprintLock, blueprintManifest].includes(file.path.split('/')[0].toLowerCase()))) throw new BadRequestException('功能不能產生藍圖保留檔案');
  enforceSize(files);
  return { files, digest: contentDigest(files) };
}
