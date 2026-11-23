/** @file studio sync 子指令：確認核准後依規範產生 AI 規則文件與 hook 設定；寫入只透過 applyPlan，最後才修改 git 設定。 */
import { chmodSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { applyPlan } from './apply';
import type { CliIo, CliOptions } from './cli-types';
import { createReader, listFiles, readHooksPath, setHooksPath, syncTargetInspector } from './files';
import { preCommitPath } from './git-hook';
import { conventionsPath, recipesDirectory } from './lock';
import { approvalErrors, readRegularFile } from './project-io';
import { loadAllRecipes } from './recipes';
import { exitCodeOfSync, formatSyncText, type SyncReport } from './sync-report';
import { hooksPathLabel, planSync, type SyncPlan } from './sync';
import { parseConventions, type ConfigError } from './validation';

/** 檔案是否缺少任何執行權限位元；讀不到時視為不需要補權限。Windows 沒有執行權限位元（stat 的結果與 chmod 無關），一律回傳 false，否則 sync 永遠列為更新。 @param input 專案根目錄、相對路徑，以及作業系統（測試用，預設為目前平台）。 @returns 是否缺少執行權限。 */
export function lacksExecBit({ root, path, platform = process.platform }: { root: string; path: string; platform?: NodeJS.Platform }): boolean {
  if (platform === 'win32') return false;
  try {
    return (statSync(join(root, path)).mode & 0o111) === 0;
  } catch {
    return false;
  }
}

/** 內容已是最新但失去執行權限的 pre-commit 改列為更新（只補權限）；sync 與 upgrade 共用。 @param input 專案根目錄與 sync 變更清單（會就地修改目標狀態）。 */
export function flagMissingExecBit({ root, plan }: { root: string; plan: SyncPlan }): void {
  const hook = plan.targets.find(item => item.target === 'gitHook');
  if (hook?.status === 'unchanged' && lacksExecBit({ root, path: preCommitPath })) {
    hook.status = 'update';
    hook.reason = '補上執行權限';
  }
}

/** sync 寫檔之後的步驟：需要時把 pre-commit 設為 755、hooksPath 狀態為 create 時設定 core.hooksPath；sync 與 upgrade 共用。 @param input 專案根目錄與 sync 變更清單。 @returns 錯誤；空陣列代表完成。錯誤訊息與現行 runSync 相同。 */
export function finishSync({ root, plan }: { root: string; plan: SyncPlan }): ConfigError[] {
  const hook = plan.targets.find(item => item.target === 'gitHook');
  if (hook && hook.status !== 'manual' && lacksExecBit({ root, path: preCommitPath })) {
    try {
      chmodSync(join(root, preCommitPath), 0o755);
    } catch {
      return [{ path: preCommitPath, message: '檔案已寫入，但無法把 pre-commit 設為可執行；請手動執行 chmod +x .studio/hooks/pre-commit' }];
    }
  }
  const hooksPath = plan.targets.find(item => item.target === 'hooksPath');
  if (hooksPath?.status === 'create' && !setHooksPath({ root })) {
    return [{ path: hooksPathLabel, message: '檔案已寫入，但設定 core.hooksPath 失敗；請手動執行 git config core.hooksPath .studio/hooks' }];
  }
  return [];
}

/** 執行 studio sync。 @param input 專案根目錄、參數與輸入輸出。 @returns 結束碼。 */
export function runSync({ root, options, io }: { root: string; options: CliOptions; io: CliIo }): number {
  const emit = (report: SyncReport) => {
    io.stdout(options.json ? `${JSON.stringify(report, null, 2)}\n` : formatSyncText({ report, color: io.color }));
    return exitCodeOfSync(report);
  };
  const fail = (errors: ConfigError[]) => emit({ enabled: false, targets: [], applied: false, errors });
  try {
    const conventionsText = readFileSync(join(root, conventionsPath), 'utf8');
    const parsed = parseConventions(conventionsText);
    if (!parsed.value) return fail(parsed.errors);
    const conventions = parsed.value;
    const listing = listFiles({ root });
    const unapproved = approvalErrors({ root, conventionsText, listing });
    if (unapproved.length) return fail(unapproved);
    const read = createReader({ root });
    const recipeFiles = new Map<string, string>();
    for (const path of listing.files) {
      if (!path.startsWith(recipesDirectory)) continue;
      const result = read(path);
      if ('text' in result) recipeFiles.set(path, result.text);
    }
    const recipes = loadAllRecipes({ files: recipeFiles, conventions }).recipes.map(item => item.recipe);
    const plan = planSync({
      conventions,
      recipes,
      readText: path => readRegularFile({ root, path }),
      hooksPath: readHooksPath({ root }),
      targetInfo: syncTargetInspector({ root }),
    });
    if (!plan) return emit({ enabled: false, targets: [], applied: false, errors: [] });
    flagMissingExecBit({ root, plan });
    const report: SyncReport = { enabled: true, targets: plan.targets, applied: false, errors: [] };
    if (!options.yes) return emit(report);
    if (plan.create.length || plan.edits.length) {
      const applied = applyPlan({ root, plan });
      if (!applied.ok) return emit({ ...report, errors: [{ path: '(寫入)', message: applied.message }] });
    }
    const finished = finishSync({ root, plan });
    if (finished.length) return emit({ ...report, applied: true, errors: finished });
    return emit({ ...report, applied: true });
  } catch (error) {
    if (options.debug) io.stderr(`${error instanceof Error ? error.stack : String(error)}\n`);
    return fail([{ path: '(讀取)', message: '讀取規範或專案檔案失敗' }]);
  }
}
