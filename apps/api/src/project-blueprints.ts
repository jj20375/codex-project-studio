/** @file 將固定的藍圖版本、能力與聊天連結，供建案、功能產生、驗收及版本比較使用。 */
import { BadRequestException } from '@nestjs/common';
import { lstat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { auditBlueprint, auditRoot, readAuditFile } from './blueprint-audit';
import { blueprintLock } from './blueprint-validation';
import { loadBlueprint, renderBlueprint } from './blueprints';
import { config } from './config';
import type { Session, SessionSelection } from './db';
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
  return { digest: rendered.digest, files: rendered.files.map(file => file.path), modules: rendered.lock.modules };
}

/** 使用聊天內的建案快照，忽略之後對主機範本及能力設定的修改。 */
export async function sessionBlueprint(session: Session) {
  const selection = session.selection;
  if (!session.templateId || !selection?.blueprint) throw new BadRequestException('這個聊天沒有鎖定架構藍圖');
  const release = await loadBlueprint({ id: session.templateId, version: selection.blueprint.version });
  if (release.digest !== selection.blueprint.digest) throw new BadRequestException('藍圖版本內容不符合建案紀錄');
  return { release, selection, templateId: session.templateId, name: selection.blueprint.name };
}

/** 使用鎖定版本重建應存在的檔案清單，再檢查實際專案。 */
export async function projectAudit(session: Session) {
  const snapshot = await sessionBlueprint(session);
  const root = await auditRoot({ workspace: config.WORKSPACE_DIR, id: session.id });
  const { files } = renderBlueprint({ ...snapshot, ...snapshot.selection });
  const manifest = snapshot.release.manifest;
  const fixed = new Map(files.filter(file => file.path === blueprintLock || manifest.rules.fixedFiles.includes(file.path))
    .map(file => [file.path, file.text]));
  const audit = await auditBlueprint({ root, manifest, required: files.map(file => file.path), fixed });
  return { ...audit, version: snapshot.release.manifest.version, digest: snapshot.release.digest };
}

/** 依原版、目標版本與工作區現況列出差異，供工程師合併與審查。 */
export async function compareProjectBlueprint({ session, version }: { session: Session; version: string }) {
  const current = await sessionBlueprint(session);
  const next = await loadBlueprint({ id: current.templateId, version });
  const root = await auditRoot({ workspace: config.WORKSPACE_DIR, id: session.id });
  const base = new Map(renderBlueprint({ ...current, ...current.selection }).files.map(file => [file.path, file.text]));
  const template = await findTemplate(current.templateId);
  const selection = selectionSnapshot({ template, selected: current.selection.capabilities.filter(id => next.published.items.some(item => item.id === id)), published: next.published });
  const rendered = renderBlueprint({ ...current, ...selection, release: next });
  const target = new Map(rendered.files.map(file => [file.path, file.text]));
  const changes = [];
  for (const path of new Set([...base.keys(), ...target.keys()])) {
    if (base.get(path) === target.get(path)) continue;
    const info = await lstat(resolve(root, path)).catch(error => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    });
    let matches = !info && !base.has(path);
    if (info) {
      try { matches = await readAuditFile({ root, path }) === base.get(path); }
      catch { matches = false; }
    }
    const kind = !base.has(path) ? 'added' : !target.has(path) ? 'removed' : 'changed';
    changes.push({ path, kind, locallyChanged: !matches });
  }
  return {
    changes,
    removedCapabilities: current.selection.capabilities.filter(id => !selection.capabilities.includes(id)),
    addedCapabilities: selection.capabilities.filter(id => !current.selection.capabilities.includes(id)),
    modules: rendered.lock.modules,
    rulesChanged: JSON.stringify(current.release.manifest.rules) !== JSON.stringify(next.manifest.rules) ||
      JSON.stringify(current.release.published) !== JSON.stringify(next.published),
  };
}

/** 後續任務沿用專案鎖定的原始規範及能力，不依賴範本主機連線。 */
export function managedProjectInstructions(selection: SessionSelection) {
  const snapshot = selection.blueprint!;
  const rules = snapshot.rules.flatMap(item => [
    `■ ${item.name}（${item.id}）`,
    ...item.rules.map(rule => `  - ${rule}`),
    ...item.verification.map(check => `  - 驗證：${check}`),
  ]);
  return [
    `本聊天使用架構藍圖 ${snapshot.version} 建立「${snapshot.name}」。`,
    '骨架已由系統建立於 project/。先讀 project/AGENTS.md 與 project/architecture.lock.json。',
    '依既有分層、命名、設定與功能示例實作專屬業務，不自行改動架構藍圖紀錄。沒有現成模組的能力依下列規範實作。',
    '驗證後逐項說明已執行、失敗及尚未執行的檢查。',
    ...rules,
  ].join('\n');
}
