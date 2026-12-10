/** @file 將固定的藍圖版本、能力與聊天連結，供建案展開、版本比較及後續任務指示使用，並為升級展開目標版本的規範、功能範本與藍圖固定檔；只讀取工作區專案，不修改。 */
import { BadRequestException } from '@nestjs/common';
import { lstat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { conventionsPath } from './blueprint-validation';
import { loadBlueprint, renderBlueprint } from './blueprints';
import { config } from './config';
import type { Session, SessionSelection } from './db';
import { projectRoot, readProjectFile } from './project-fs';
import { destinationLines } from './template-instructions';
import { findTemplate, selectionSnapshot } from './templates';

/** 解析建立預覽；系統只產生該版本已發布且使用者勾選的檔案。 */
export async function planProject({ templateId, version, name, selected }: {
  templateId: string; version: string; name: string; selected?: string[];
}) {
  const template = await findTemplate(templateId);
  const release = await loadBlueprint({ id: template.id, version });
  const selection = selectionSnapshot({ template, selected, published: release.published });
  const rendered = renderBlueprint({ release, name, templateId, ...selection });
  return { release, selection, rendered };
}

/** 將建案清單與版本資訊提供給畫面確認。 */
export function projectPlanView(plan: Awaited<ReturnType<typeof planProject>>) {
  const { rendered } = plan;
  return { digest: rendered.digest, files: rendered.files.map(file => file.path), modules: rendered.modules };
}

/** 比較 X.Y.Z 版本，呼叫端須先驗證格式；各段以數字比較，不會把 1.10.0 當成比 1.9.0 小。 @param input 左右兩個版本。 @returns 負數、0 或正數。 */
export function compareVersions({ left, right }: { left: string; right: string }): number {
  const a = left.split('.').map(Number);
  const b = right.split('.').map(Number);
  for (let index = 0; index < 3; index++) if (a[index] !== b[index]) return a[index] - b[index];
  return 0;
}

/** 升級來源只送規範與功能範本，任何 .git 開頭的路徑段都不送；與 runner 的 isUpgradeSourcePath 相同（API 不依賴 runner 套件，故重複定義）。 @param path 專案相對路徑。 @returns 是否屬於升級來源。 */
export function isUpgradeSourcePath(path: string): boolean {
  if (path.split('/').some(segment => segment.toLowerCase().startsWith('.git'))) return false;
  return path === '.studio/conventions.json' || (path.startsWith('.studio/recipes/') && path.length > '.studio/recipes/'.length);
}

/** sync 管理、不可當作固定檔帶入的檔案（小寫）。 */
const syncManagedFiles: readonly string[] = ['agents.md', 'claude.md', '.claude/settings.json'];

/** 升級來源中的藍圖固定檔：列在目標版本規範的 fixed，不在 .studio/ 底下、不是 sync 管理的檔案、沒有 .git 開頭的路徑段（皆不分大小寫）；與 runner 的 isFixedUpgradePath、studio 的 isFixedSourcePath 相同。 @param input 路徑與目標版本規範的 fixed。 @returns 是否屬於升級來源。 */
export function isFixedUpgradePath({ path, fixed }: { path: string; fixed: readonly string[] }): boolean {
  const lower = path.toLowerCase();
  return fixed.includes(path) && !lower.startsWith('.studio/') && !syncManagedFiles.includes(lower)
    && !path.split('/').some(segment => segment.toLowerCase().startsWith('.git'));
}

/** 從展開後的規範取出 fixed；格式不對時回傳空陣列（藍圖發布時已驗證，實際上不會發生）。 @param text conventions.json 文字。 @returns fixed 路徑清單。 */
function fixedOf(text: string | undefined): string[] {
  try {
    const value: unknown = JSON.parse((text ?? '').replace(/^\uFEFF/, ''));
    const fixed = typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as { fixed?: unknown }).fixed : undefined;
    return Array.isArray(fixed) ? fixed.filter((item): item is string => typeof item === 'string') : [];
  } catch { return []; }
}

/** 依聊天快照與目標版本展開升級來源：目標版本須比快照新；沿用「比較版本」的能力篩選（目標版本未提供的能力移除），以原專案代號展開並注入開發準則，取 .studio 的規範、功能範本與規範宣告的固定檔（固定檔屬於藍圖，studio 只在專案沒有或未被改動時寫入）。 @param input 聊天與目標版本。 @returns 送給 runner 的檔案、套用成功後寫回的選擇快照與能力差異。 */
export async function planProjectUpgrade({ session, version }: { session: Session; version: string }) {
  const current = await sessionBlueprint(session);
  if (compareVersions({ left: version, right: current.selection.blueprint!.version }) <= 0) throw new BadRequestException('只能升級到比目前更新的藍圖版本');
  const next = await loadBlueprint({ id: current.templateId, version });
  const template = await findTemplate(current.templateId);
  const selection = selectionSnapshot({ template, selected: current.selection.capabilities.filter(id => next.published.items.some(item => item.id === id)), published: next.published });
  const rendered = renderBlueprint({ ...current, ...selection, release: next });
  const fixed = fixedOf(rendered.files.find(file => file.path === conventionsPath)?.text);
  return {
    files: rendered.files.filter(file => isUpgradeSourcePath(file.path) || isFixedUpgradePath({ path: file.path, fixed })),
    selection: { ...selection, blueprint: { name: current.name, version: next.manifest.version, digest: next.digest } } satisfies SessionSelection,
    addedCapabilities: selection.capabilities.filter(id => !current.selection.capabilities.includes(id)),
    removedCapabilities: current.selection.capabilities.filter(id => !selection.capabilities.includes(id)),
  };
}

/** 使用聊天內的建案快照，忽略之後對主機範本及能力設定的修改。 */
export async function sessionBlueprint(session: Session) {
  const selection = session.selection;
  if (!session.templateId || !selection?.blueprint) throw new BadRequestException('這個聊天沒有鎖定架構藍圖');
  const release = await loadBlueprint({ id: session.templateId, version: selection.blueprint.version });
  if (release.digest !== selection.blueprint.digest) throw new BadRequestException('藍圖版本內容不符合建案紀錄');
  return { release, selection, templateId: session.templateId, name: selection.blueprint.name };
}

/** 取出 conventions.json 去掉頂層 version 後的正規化文字：version 必須等於藍圖版本，每個新版本都會不同，不代表規範有變。 @param text 展開後的 conventions.json 文字，檔案不存在時為 undefined。 @returns 正規化文字；檔案不存在為 undefined，無法解析或不是 JSON 物件為 null。 */
export function conventionsWithoutVersion(text: string | undefined) {
  if (text === undefined) return undefined;
  try {
    const value: unknown = JSON.parse(text);
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
    const { version: _version, ...rest } = value as Record<string, unknown>;
    return JSON.stringify(rest);
  } catch { return null; }
}

/** 規範是否變動：`.studio/conventions.json` 除 version 以外的內容不同（無法解析視為不同），或 `.studio/recipes/` 底下有檔案新增、修改或移除；功能範本改變也會影響之後產生的程式。 @param input 原版與目標版本展開後的檔案（路徑對內容）。 @returns 是否需要提醒工程師審查規範差異。 */
export function rulesChanged({ base, target }: { base: ReadonlyMap<string, string>; target: ReadonlyMap<string, string> }) {
  const before = conventionsWithoutVersion(base.get(conventionsPath));
  const after = conventionsWithoutVersion(target.get(conventionsPath));
  if (before === null || after === null || before !== after) return true;
  return [...new Set([...base.keys(), ...target.keys()])].some(path => path.startsWith('.studio/recipes/') && base.get(path) !== target.get(path));
}

/** studio sync 會在這些文件加入管理區塊；比較版本時要先去掉區塊，否則專案內的文件永遠與範本不同。 */
const managedDocuments: ReadonlySet<string> = new Set(['AGENTS.md', 'CLAUDE.md']);

/** 去掉第一個 studio sync 管理區塊（從開始標記那一行到結束標記那一行），只整理區塊兩側緊鄰的空行，文件其他地方的空行與換行不動。沒有區塊或標記不成對時原樣回傳。 @param text 文件文字。 @returns 去掉區塊後的文字。 */
export function withoutManagedBlock(text: string): string {
  const lines = text.split(/\r?\n/);
  const begin = lines.findIndex(line => /^<!-- studio:begin(?:\s[^>]*)?-->$/.test(line.trim()));
  const end = begin < 0 ? -1 : lines.findIndex((line, index) => index > begin && line.trim() === '<!-- studio:end -->');
  if (begin < 0 || end < 0) return text;
  const before = lines.slice(0, begin);
  const after = lines.slice(end + 1);
  while (before.length && before[before.length - 1].trim() === '') before.pop();
  while (after.length && after[0].trim() === '') after.shift();
  return [before.join('\n'), after.join('\n')].filter(part => part !== '').join('\n\n');
}

/** 依原版、目標版本與工作區現況列出差異，供工程師合併與審查。 */
export async function compareProjectBlueprint({ session, version }: { session: Session; version: string }) {
  const current = await sessionBlueprint(session);
  const next = await loadBlueprint({ id: current.templateId, version });
  const root = await projectRoot({ workspace: config.WORKSPACE_DIR, id: session.id });
  const base = new Map(renderBlueprint({ ...current, ...current.selection }).files.map(file => [file.path, file.text]));
  const template = await findTemplate(current.templateId);
  const selection = selectionSnapshot({ template, selected: current.selection.capabilities.filter(id => next.published.items.some(item => item.id === id)), published: next.published });
  const rendered = renderBlueprint({ ...current, ...selection, release: next });
  const target = new Map(rendered.files.map(file => [file.path, file.text]));
  /** 比較前的正規化：AGENTS.md、CLAUDE.md 先統一成 LF（有沒有區塊都一樣），再去掉 studio sync 的管理區塊（它放在文件最前面）與前後空白。 */
  const comparable = (path: string, text: string | undefined) => text !== undefined && managedDocuments.has(path) ? withoutManagedBlock(text.replace(/\r\n/g, '\n')).trim() : text;
  const changes = [];
  for (const path of new Set([...base.keys(), ...target.keys()])) {
    if (base.get(path) === target.get(path)) continue;
    const info = await lstat(resolve(root, path)).catch(error => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    });
    let matches = !info && !base.has(path);
    if (info) {
      try { matches = comparable(path, await readProjectFile({ root, path })) === comparable(path, base.get(path)); }
      catch { matches = false; }
    }
    const kind = !base.has(path) ? 'added' : !target.has(path) ? 'removed' : 'changed';
    changes.push({ path, kind, locallyChanged: !matches });
  }
  return {
    changes,
    removedCapabilities: current.selection.capabilities.filter(id => !selection.capabilities.includes(id)),
    addedCapabilities: selection.capabilities.filter(id => !current.selection.capabilities.includes(id)),
    modules: rendered.modules,
    rulesChanged: rulesChanged({ base, target }),
  };
}

/** 後續任務沿用專案鎖定的原始規範及能力，不依賴範本主機連線；規範本身已寫進專案的 AGENTS.md，這裡只指示工作流程。 @param selection 建案時保存的選擇快照。 @returns 加入每個任務的固定指示。 */
export function managedProjectInstructions(selection: SessionSelection) {
  const snapshot = selection.blueprint!;
  return [
    `本聊天使用架構藍圖 ${snapshot.version} 建立「${snapshot.name}」。`,
    '骨架已由系統建立於 project/，開始前先讀 project/AGENTS.md，其中的專案規範與開發準則必須遵守。',
    '修改後在 project/ 執行 node .studio/studio.mjs check，結束碼為 0 才算完成；新增功能先執行 node .studio/studio.mjs new --list，有合適的範本就用範本產生。',
    '不要修改 .studio/ 內的檔案；規範需要調整時告知負責人。',
    '驗證後逐項說明已執行、失敗及尚未執行的檢查。',
    ...destinationLines(selection),
  ].join('\n');
}
