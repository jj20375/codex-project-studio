/** @file studio sync 子指令：確認核准後依規範產生 AI 規則文件與 hook 設定；寫入只透過 applyPlan，最後才修改 git 設定。 */
import { chmodSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { applyPlan } from './apply';
import type { CliIo, CliOptions } from './cli-types';
import { createReader, listFiles, readHooksPath, setHooksPath } from './files';
import { preCommitPath } from './git-hook';
import { conventionsPath, recipesDirectory } from './lock';
import { approvalErrors, pathExists, readRegularFile } from './project-io';
import { loadAllRecipes } from './recipes';
import { exitCodeOfSync, formatSyncText, type SyncReport } from './sync-report';
import { hooksPathLabel, planSync } from './sync';
import { parseConventions, type ConfigError } from './validation';

/** 檔案是否缺少任何執行權限位元；讀不到時視為不需要補權限。 @param input 專案根目錄與相對路徑。 @returns 是否缺少執行權限。 */
function lacksExecBit({ root, path }: { root: string; path: string }): boolean {
  try {
    return (statSync(join(root, path)).mode & 0o111) === 0;
  } catch {
    return false;
  }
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
      unusable: path => (pathExists({ root, path }) && readRegularFile({ root, path }) === null ? '是符號連結或非一般檔案，請手動處理' : null),
    });
    if (!plan) return emit({ enabled: false, targets: [], applied: false, errors: [] });
    /** 內容已是最新但失去執行權限的 pre-commit，改列為更新（只補權限）。 */
    const hook = plan.targets.find(item => item.target === 'gitHook');
    if (hook?.status === 'unchanged' && lacksExecBit({ root, path: preCommitPath })) {
      hook.status = 'update';
      hook.reason = '補上執行權限';
    }
    const report: SyncReport = { enabled: true, targets: plan.targets, applied: false, errors: [] };
    if (!options.yes) return emit(report);
    if (plan.create.length || plan.edits.length) {
      const applied = applyPlan({ root, plan });
      if (!applied.ok) return emit({ ...report, errors: [{ path: '(寫入)', message: applied.message }] });
    }
    if (hook && hook.status !== 'manual' && lacksExecBit({ root, path: preCommitPath })) {
      try {
        chmodSync(join(root, preCommitPath), 0o755);
      } catch {
        return emit({ ...report, applied: true, errors: [{ path: preCommitPath, message: '檔案已寫入，但無法把 pre-commit 設為可執行；請手動執行 chmod +x .studio/hooks/pre-commit' }] });
      }
    }
    const hooksPath = plan.targets.find(item => item.target === 'hooksPath');
    if (hooksPath?.status === 'create' && !setHooksPath({ root })) {
      return emit({ ...report, applied: true, errors: [{ path: hooksPathLabel, message: '檔案已寫入，但設定 core.hooksPath 失敗；請手動執行 git config core.hooksPath .studio/hooks' }] });
    }
    return emit({ ...report, applied: true });
  } catch (error) {
    if (options.debug) io.stderr(`${error instanceof Error ? error.stack : String(error)}\n`);
    return fail([{ path: '(讀取)', message: '讀取規範或專案檔案失敗' }]);
  }
}
