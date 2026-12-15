/** @file 建立與試建藍圖專案：只接受已驗證的檔案清單，在暫存資料夾內寫檔並以映像內的 studio 完成 lock、sync、check，成功後才改名為正式專案；試建可再於 Codex 沙盒內執行藍圖的準備與檢查指令。錯誤訊息不含路徑。 */
import { copyFile, constants, lstat, mkdir, mkdtemp, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { z } from 'zod';
import { assertChecksPassed, declaredCommands, runBlueprintCommands, type CheckResult, type SandboxExec } from './blueprint-commands.js';
import { parseJson, runSafe, runStudio, SafeError, studioBinary, type RunResult } from './studio-runner.js';

/** 藍圖檔案總大小上限（位元組），與 API 的 blueprintByteLimit 一致。 */
const maxTotalBytes = 4 * 1024 * 1024;
/** git init 的逾時（毫秒）。 */
const gitInitTimeoutMs = 30_000;
/** 建置時 studio lock、sync、check 各自的逾時（毫秒）；API 的 runner/createProject、runner/verifyBlueprint 逾時（apps/api/src/runner.ts）須大於 git init 加三個步驟的總和。 */
const buildStepTimeoutMs = 120_000;
/** 錯誤訊息中保留的 studio 輸出長度。 */
const maxOutputChars = 1200;

/** 單一藍圖檔案：每段路徑只允許安全字元、不含 . 與 ..，避免路徑逃逸。 */
export const blueprintFileSchema = z.object({
  path: z.string().max(240).refine(path => path.split('/').every(part =>
    /^[a-zA-Z0-9._-]+$/.test(part) && part !== '.' && part !== '..')),
  text: z.string().max(640 * 1024),
}).strict();

/** 逐檔建立父資料夾並以獨占方式（wx）寫入，不覆蓋既有檔案；路徑須已通過 blueprintFileSchema。 @param input 目的資料夾與檔案清單。 */
export async function writeFiles({ dir, files }: { dir: string; files: Array<{ path: string; text: string }> }): Promise<void> {
  for (const file of files) {
    const target = resolve(dir, file.path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, file.text, { flag: 'wx' });
  }
}

/** 路徑不存在時回傳 null，其他檔案系統錯誤仍須停止。 @param path 要檢查的路徑。 @returns 檔案狀態或 null。 */
function existing(path: string) {
  return lstat(path).catch(error => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  });
}

/** 由 runner 產生、不可由藍圖提供的路徑（以小寫比對，避免大小寫變體繞過）。 */
function reserved(path: string): boolean {
  const lower = path.toLowerCase();
  return lower === '.studio/lock.json' || lower === '.studio/studio.mjs'
    || lower === '.studio/hooks' || lower.startsWith('.studio/hooks/')
    || lower === '.git' || lower.startsWith('.git/');
}

/** 檔案清單 schema：沿用路徑規則（每段安全字元、無 . 與 ..、≤ 240 字、單檔 ≤ 640 KiB、整批 ≤ 4 MiB、1～600 個），另外拒絕保留路徑、大小寫重複與總量過大，避免藍圖覆蓋 lock、hooks、git 設定或由 runner 複製的 studio。 */
export const filesSchema = z.array(blueprintFileSchema)
  .min(1).max(600)
  .refine(files => files.every(file => !reserved(file.path)), { error: '檔案路徑包含保留位置' })
  .refine(files => new Set(files.map(file => file.path.toLowerCase())).size === files.length, { error: '檔案路徑重複' })
  .refine(files => files.reduce((sum, file) => sum + Buffer.byteLength(file.text), 0) <= maxTotalBytes, { error: '藍圖內容過大' });

/** 建案輸入：session 識別碼與檔案清單。 */
export const createInputSchema = z.object({ sessionId: z.uuid(), files: filesSchema }).strict();
/** 試建輸入：檔案清單；commands 為 true 時另在沙盒內執行 setup（藍圖宣告的準備指令，例如安裝套件）與規範的檢查指令。 */
export const verifyInputSchema = z.object({
  files: filesSchema,
  commands: z.boolean().default(false),
  setup: z.array(z.string().min(1).max(500)).max(8).default([]),
}).strict();

/** 試建成功時回報的範本摘要。 */
export interface RecipeEntry {
  /** 範本識別碼。 */
  id: string;
  /** 範本名稱。 */
  name: string;
  /** 範本說明。 */
  description: string;
  /** 範本參數定義，由 studio 輸出，原樣交給呼叫端。 */
  params: Record<string, unknown>;
}

/** 整理 studio 輸出：取 stdout 或 stderr，把專案絕對路徑換成佔位文字，截到上限。 @param input 結果與專案資料夾。 @returns 可回報給使用者的文字。 */
export async function summarize({ result, dir }: { result: RunResult; dir: string }): Promise<string> {
  let text = result.stdout.trim() || result.stderr.trim();
  // macOS 的暫存資料夾為連結，studio 可能印出真實路徑，兩種寫法都要換掉
  for (const path of new Set([dir, await realpath(dir).catch(() => dir)])) text = text.replaceAll(path, '<專案>');
  // 逾時、無法啟動或輸出過大時沒有任何輸出，訊息不能留下空白
  if (!text) return result.code === -1 ? '逾時或無法執行' : `沒有輸出（結束碼 ${result.code}）`;
  return text.slice(0, maxOutputChars);
}

/** 在 dir 內依序：寫檔（wx）→ 複製 studio.mjs 到 .studio/studio.mjs → git init → studio lock → studio sync --yes → studio check --no-commands（結束碼必須 0）；任一步失敗丟 SafeError。 @param input 空的專案資料夾與已驗證的檔案清單。 */
export async function buildProject({ dir, files }: { dir: string; files: Array<{ path: string; text: string }> }): Promise<void> {
  /** 失敗時統一訊息格式。 */
  const fail = (step: string, detail = '') => new SafeError(`藍圖建置失敗（${step}）：${detail}`);
  try { await writeFiles({ dir, files }); }
  catch { throw fail('寫檔', '檔案無法寫入，請確認路徑沒有重複或互相衝突'); }
  try {
    await mkdir(resolve(dir, '.studio'), { recursive: true });
    await copyFile(await studioBinary(), resolve(dir, '.studio/studio.mjs'), constants.COPYFILE_EXCL);
  } catch (error) {
    if (error instanceof SafeError) throw error;
    throw fail('複製 studio', '無法複製 studio.mjs');
  }
  const init = await runSafe({ command: 'git', args: ['init', '--initial-branch=main'], cwd: dir, timeoutMs: gitInitTimeoutMs });
  if (init.code !== 0) throw fail('git init', await summarize({ result: init, dir }));
  const steps: Array<{ name: string; args: string[] }> = [
    { name: 'lock', args: ['lock'] },
    { name: 'sync', args: ['sync', '--yes'] },
    { name: 'check', args: ['check', '--no-commands'] },
  ];
  for (const step of steps) {
    const result = await runStudio({ root: dir, args: step.args, timeoutMs: buildStepTimeoutMs });
    if (result.code !== 0) throw fail(step.name, await summarize({ result, dir }));
  }
}

/** 建案：驗證輸入、確認 session 資料夾與 project 不存在，在 session 資料夾內的暫存資料夾建置，成功後再次確認 project 不存在才改名為 project，最後一律刪除暫存。工作區與 session 資料夾都不可為連結。 @param input 工作區與未驗證的輸入。 @returns 寫入的檔案數。 */
export async function createProject({ workspace, value }: { workspace: string; value: unknown }): Promise<{ files: number }> {
  const { sessionId, files } = createInputSchema.parse(value);
  const root = resolve(await realpath(workspace), sessionId);
  await mkdir(root, { recursive: true });
  if (await realpath(root) !== root) throw new SafeError('無效的工作區');
  const project = resolve(root, 'project');
  if (await existing(project)) throw new SafeError('專案工作區已存在');
  const staging = await mkdtemp(resolve(root, '.blueprint-'));
  try {
    await buildProject({ dir: staging, files });
    if (await existing(project)) throw new SafeError('專案工作區已存在');
    try { await rename(staging, project); }
    catch { throw new SafeError('無法建立專案工作區'); }
    return { files: files.length };
  } finally { await rm(staging, { recursive: true, force: true }); }
}

/** 發布前試建：在系統暫存資料夾走完整建置，再執行 new --list --json，範本有錯誤視為失敗；要求完整檢查時再於沙盒內執行準備與檢查指令，任一項失敗視為失敗；最後一律刪除暫存。 @param input 未驗證的輸入與沙盒執行函式。 @returns 範本清單與檢查結果（未要求完整檢查時為空陣列）。 */
export async function verifyBlueprint({ value, exec }: { value: unknown; exec: SandboxExec }): Promise<{ recipes: RecipeEntry[]; checks: CheckResult[] }> {
  const { files, commands, setup } = verifyInputSchema.parse(value);
  const root = await mkdtemp(resolve(tmpdir(), 'blueprint-verify-'));
  const dir = resolve(root, 'project');
  try {
    await mkdir(dir);
    await buildProject({ dir, files });
    const result = await runStudio({ root: dir, args: ['new', '--list', '--json'] });
    const list = parseJson<{ recipes?: RecipeEntry[]; errors?: Array<{ path: string; message: string }> }>(result.stdout);
    if (!list || !Array.isArray(list.recipes) || !Array.isArray(list.errors)) throw new SafeError(`藍圖建置失敗（範本檢查）：${await summarize({ result, dir })}`);
    if (result.code !== 0 || list.errors.length) {
      const detail = list.errors.map(error => `${error.path}：${error.message}`).join('；') || '範本清單無法讀取';
      throw new SafeError(`藍圖建置失敗（範本檢查）：${await summarize({ result: { ...result, stdout: detail }, dir })}`);
    }
    if (!commands) return { recipes: list.recipes, checks: [] };
    const conventions = files.find(file => file.path === '.studio/conventions.json')?.text;
    const checks = await runBlueprintCommands({ root, setup, commands: declaredCommands(conventions), exec });
    assertChecksPassed(checks);
    return { recipes: list.recipes, checks };
  } finally { await rm(root, { recursive: true, force: true }); }
}
