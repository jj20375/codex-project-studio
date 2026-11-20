/** @file studio sync 子指令：確認核准後依規範產生 AI 規則文件與 hook 設定；寫入只透過 applyPlan，最後才修改 git 設定。 */
import { chmodSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { applyPlan } from './apply';
import type { CliIo, CliOptions } from './cli-types';
import { createReader, listFiles, readHooksPath, setHooksPath } from './files';
import { preCommitPath } from './git-hook';
import { conventionsPath, recipesDirectory } from './lock';
import { approvalErrors, readRegularFile } from './project-io';
import { loadAllRecipes } from './recipes';
import { exitCodeOfSync, formatSyncText, type SyncReport } from './sync-report';
import { hooksPathLabel, planSync } from './sync';
import { parseConventions, type ConfigError } from './validation';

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
    const plan = planSync({ conventions, recipes, readText: path => readRegularFile({ root, path }), hooksPath: readHooksPath({ root }) });
    if (!plan) return emit({ enabled: false, targets: [], applied: false, errors: [] });
    const report: SyncReport = { enabled: true, targets: plan.targets, applied: false, errors: [] };
    if (!options.yes) return emit(report);
    if (plan.create.length || plan.edits.length) {
      const applied = applyPlan({ root, plan });
      if (!applied.ok) return emit({ ...report, errors: [{ path: '(寫入)', message: applied.message }] });
    }
    const hook = plan.targets.find(item => item.target === 'gitHook');
    if (hook && (hook.status === 'create' || hook.status === 'update')) chmodSync(join(root, preCommitPath), 0o755);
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
