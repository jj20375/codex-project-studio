/** @file studio new 子指令：確認核准、載入範本、解析參數、產生變更清單，加 --yes 時寫入並檢查；寫入只透過 applyPlan。 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { applyPlan } from './apply';
import type { CliIo, CliOptions } from './cli-types';
import { checkProject } from './engine';
import { createReader, listFiles, typeScriptLoader, type FileListing } from './files';
import { conventionsPath, lockPath } from './lock';
import { nameVariants } from './names';
import { emptyNewReport, exitCodeOfNew, formatNewText, formatRecipeList, newReportFromPlan, type NewReport, type RecipeListEntry } from './new-report';
import { approvalErrors, pathExists, readOptional, readRecipeFiles, readRegularFile, recipeIds } from './project-io';
import { loadRecipe, parseRecipeArgs, planRecipe, projectValues } from './recipes';
import { buildReport } from './report';
import { parseConventions, type ConfigError, type Conventions } from './validation';
import { toolVersion } from './version';

/** 執行 new --list。 @param input 專案根目錄、規範、檔案清單、參數與輸入輸出。 @returns 結束碼。 */
function runList({ root, conventions, listing, options, io }: { root: string; conventions: Conventions; listing: FileListing; options: CliOptions; io: CliIo }): number {
  const entries: RecipeListEntry[] = [];
  const errors: ConfigError[] = [];
  for (const id of recipeIds(listing.files)) {
    const loaded = loadRecipe({ id, files: readRecipeFiles({ root, id, files: listing.files }), conventions });
    if (loaded.value) {
      const { recipe } = loaded.value;
      entries.push({ id: recipe.id, name: recipe.name, description: recipe.description, params: recipe.params });
    } else {
      errors.push(...loaded.errors.map(error => ({ path: `${id}/${error.path}`, message: error.message })));
    }
  }
  io.stdout(options.json ? `${JSON.stringify({ recipes: entries, errors }, null, 2)}\n` : formatRecipeList({ entries, errors }));
  return errors.length ? 2 : 0;
}

/** 執行 studio new 的主要流程；讀取、規劃與寫入後檢查的非預期例外由呼叫端處理。 @param input 專案根目錄、參數、輸入輸出、輸出函式與寫入完成的回報函式。 @returns 結束碼。 */
function executeNew({ root, options, io, emit, markWritten }: { root: string; options: CliOptions; io: CliIo; emit: (report: NewReport) => number; markWritten: (report: NewReport) => void }): number {
  const fail = (errors: ConfigError[]) => emit(emptyNewReport(errors));
  const conventionsText = readFileSync(join(root, conventionsPath), 'utf8');
  const parsed = parseConventions(conventionsText);
  if (!parsed.value) return fail(parsed.errors);
  const conventions = parsed.value;
  const listing = listFiles({ root });
  const unapproved = approvalErrors({ root, conventionsText, listing });
  if (unapproved.length) return fail(unapproved);
  if (options.list) return runList({ root, conventions, listing, options, io });

  const [id, name, ...rest] = options.newArgs;
  if (!id || id.startsWith('--') || !name || name.startsWith('--')) {
    return fail([{ path: '(參數)', message: '用法：studio new <範本> <功能名稱> [--參數 值]…；可用 studio new --list 查看範本' }]);
  }
  const available = recipeIds(listing.files);
  if (!available.includes(id)) return fail([{ path: '(參數)', message: `找不到範本 ${id}，可用範本：${available.join('、') || '（無）'}` }]);
  const loaded = loadRecipe({ id, files: readRecipeFiles({ root, id, files: listing.files }), conventions });
  if (!loaded.value) return fail(loaded.errors);
  const names = nameVariants(name);
  if (!names) return fail([{ path: '(功能名稱)', message: '功能名稱須為 kebab-case（小寫英數字與連字號，1–64 字），例如 customer-orders' }]);
  const project = projectValues(conventions);
  const params = parseRecipeArgs({ recipe: loaded.value.recipe, args: rest, names, project });
  if (!params.value) return fail(params.errors);
  const planned = planRecipe({
    loaded: loaded.value, names, params: params.value, project,
    exists: path => pathExists({ root, path }),
    readText: path => readRegularFile({ root, path }),
  });
  if (!planned.value) return fail(planned.errors);
  const plan = planned.value;
  const report = newReportFromPlan({ recipe: loaded.value.recipe, name, params: params.value, plan });
  if (!options.yes || plan.conflicts.length) return emit(report);

  const applied = applyPlan({ root, plan });
  if (!applied.ok) return emit({ ...report, errors: [{ path: '(寫入)', message: applied.message }] });
  /** 檔案已在磁碟上，之後即使檢查拋出例外，也要讓呼叫端能回報已寫入的內容。 */
  markWritten({ ...report, applied: true });
  const touched = [...plan.create.map(file => file.path), ...plan.edits.map(edit => edit.path)];
  const after = listFiles({ root });
  const result = checkProject({
    conventionsText,
    lockText: readOptional(join(root, lockPath)),
    files: after.files,
    skipped: after.skipped,
    read: createReader({ root }),
    changed: touched,
    loadTypeScript: typeScriptLoader({ root }),
  });
  return emit({ ...report, applied: true, check: buildReport({ result, commands: [], mode: 'changed', toolVersion }) });
}

/** 執行 studio new：確認核准、載入範本、解析參數、產生變更清單，加 --yes 時寫入並檢查；讀取或檢查拋出例外時仍以報告回報，不讓 --json 輸出為空。 @param input 專案根目錄、參數與輸入輸出。 @returns 結束碼。 */
export function runNew({ root, options, io }: { root: string; options: CliOptions; io: CliIo }): number {
  const emit = (report: NewReport) => {
    /** new --list 一律輸出 { recipes, errors }（--json）或範本清單；提前失敗時 recipes 為空。 */
    if (options.list) {
      io.stdout(options.json ? `${JSON.stringify({ recipes: [], errors: report.errors }, null, 2)}\n` : formatRecipeList({ entries: [], errors: report.errors }));
      return exitCodeOfNew({ report, yes: false });
    }
    io.stdout(options.json ? `${JSON.stringify(report, null, 2)}\n` : formatNewText({ report, color: io.color }));
    return exitCodeOfNew({ report, yes: options.yes });
  };
  /** 已寫入磁碟的回報；非 null 代表例外發生在寫入之後。 */
  let written: NewReport | null = null;
  try {
    return executeNew({ root, options, io, emit, markWritten: report => { written = report; } });
  } catch (error) {
    if (options.debug) io.stderr(`${error instanceof Error ? error.stack : String(error)}\n`);
    if (written) return emit({ ...(written as NewReport), errors: [{ path: '(檢查)', message: '檔案已寫入，但寫入後檢查失敗；請執行 studio check 確認' }] });
    return emit(emptyNewReport([{ path: '(讀取)', message: '讀取範本或專案檔案失敗' }]));
  }
}
