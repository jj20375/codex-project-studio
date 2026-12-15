/** @file 發布前試建的完整檢查：在 Codex 沙盒內（只能寫入試建暫存資料夾，可連網下載套件）依序執行藍圖宣告的準備指令與規範的檢查指令，並判斷每一項是否通過；指令內容來自藍圖，一律只在沙盒內執行，回報的輸出把暫存路徑換成佔位文字。 */
import { existsSync } from 'node:fs';
import { mkdir, realpath } from 'node:fs/promises';
import { resolve } from 'node:path';
import { z } from 'zod';
import { sandboxFileWatchEnv } from './codex-env.js';
import { SafeError } from './studio-runner.js';

/** 沙盒執行的結果。 */
export interface SandboxResult {
  /** 結束碼。 */ exitCode: number;
  /** 標準輸出（可能被截斷）。 */ stdout: string;
  /** 標準錯誤（可能被截斷）。 */ stderr: string;
}

/** 在沙盒內執行一個 argv 指令；由 main.ts 以 Codex app-server 的 command/exec 實作，測試可替換。 */
export type SandboxExec = (input: {
  /** argv。 */ command: string[];
  /** 工作目錄。 */ cwd: string;
  /** 唯一可寫入的資料夾。 */ writableRoots: string[];
  /** 覆寫的環境變數。 */ env: Record<string, string>;
  /** 逾時（毫秒）。 */ timeoutMs: number;
}) => Promise<SandboxResult>;

/** 單一檢查項目的結果。 */
export interface CheckResult {
  /** 指令代號；準備指令為 setup-1、setup-2…。 */ id: string;
  /** 顯示名稱。 */ name: string;
  /** passed 通過、failed 失敗、unavailable 執行環境沒有所需的程式（未執行）、skipped 前面的準備指令失敗而未執行。 */ status: 'passed' | 'failed' | 'unavailable' | 'skipped';
  /** 花費時間（毫秒）。 */ durationMs: number;
  /** 失敗或無法執行時的說明與輸出結尾，已遮蔽暫存路徑。 */ detail: string;
}

/** 試建完整檢查的總時限（毫秒）；API 的 runner/verifyBlueprint 逾時須大於建置步驟加上這個時限。 */
export const commandsBudgetMs = 35 * 60_000;
/** 準備指令的單項逾時（毫秒）。 */
const setupTimeoutMs = 10 * 60_000;
/** 檢查是否有該程式的逾時（毫秒）。 */
const probeTimeoutMs = 30_000;
/** 回報的輸出長度上限。 */
const maxDetailChars = 3000;

/** 規範中的檢查指令；studio check 已驗證過完整格式，這裡只取執行需要的欄位。 */
const commandSchema = z.object({ id: z.string(), name: z.string(), run: z.string().min(1), timeoutSeconds: z.number().int().positive().optional(), when: z.string().optional() });

/** 從試建檔案中的規範取出檢查指令。 @param text conventions.json 文字。 @returns 指令清單；沒有或格式不對為空陣列。 */
export function declaredCommands(text: string | undefined): Array<z.infer<typeof commandSchema>> {
  try {
    const value = JSON.parse((text ?? '').replace(/^﻿/, '')) as { commands?: unknown };
    const parsed = z.array(commandSchema).safeParse(value.commands ?? []);
    return parsed.success ? parsed.data : [];
  } catch { return []; }
}

/** 指令的第一個字（要執行的程式）；開頭是環境變數設定或含 shell 語法時回傳 null，改為直接執行。 @param run 指令文字。 @returns 程式名稱或 null。 */
export function programOf(run: string): string | null {
  const first = run.trim().split(/\s+/)[0] ?? '';
  return /^[A-Za-z0-9._/-]+$/.test(first) ? first : null;
}

/** 沙盒內指令的環境：HOME、套件快取與暫存都放在試建資料夾內，關閉遙測、互動、常駐建置服務與設定檔監看，結束後隨資料夾一起刪除。 @param home 試建資料夾內的 home。 @returns 環境變數。 */
export function sandboxEnv(home: string): Record<string, string> {
  return {
    HOME: home, TMPDIR: resolve(home, 'tmp'), XDG_CACHE_HOME: resolve(home, '.cache'), CI: '1',
    npm_config_cache: resolve(home, '.npm'), npm_config_update_notifier: 'false', npm_config_fund: 'false', npm_config_audit: 'false',
    DOTNET_CLI_HOME: home, NUGET_PACKAGES: resolve(home, '.nuget/packages'), DOTNET_NOLOGO: '1', DOTNET_CLI_TELEMETRY_OPTOUT: '1',
    DOTNET_SKIP_FIRST_TIME_EXPERIENCE: '1', DOTNET_CLI_USE_MSBUILD_SERVER: '0', MSBUILDDISABLENODEREUSE: '1', UseSharedCompilation: 'false',
    ASTRO_TELEMETRY_DISABLED: '1',
    // 與 Codex 任務相同：關閉沙盒內會卡住的設定檔監看
    ...sandboxFileWatchEnv,
  };
}

/** 整理輸出：取 stderr 與 stdout 的結尾，換掉暫存路徑。 @param input 執行結果與要遮蔽的路徑。 @returns 說明文字。 */
function detailOf({ result, hide }: { result: SandboxResult; hide: string[] }): string {
  let text = [result.stdout.trim(), result.stderr.trim()].filter(Boolean).join('\n');
  for (const path of hide) text = text.replaceAll(path, '<專案>');
  return text.length > maxDetailChars ? `…${text.slice(-maxDetailChars)}` : text;
}

/**
 * 在沙盒內依序執行準備指令與檢查指令。準備指令失敗時其餘項目標為 skipped；程式不存在的項目標為 unavailable 並繼續；
 * 全部時間不超過 commandsBudgetMs，超過時剩下的項目標為 skipped。
 * @param input 試建資料夾（含 project/）、準備指令、檢查指令與沙盒執行函式。
 * @returns 每一項的結果。
 */
export async function runBlueprintCommands({ root, setup, commands, exec }: {
  root: string; setup: readonly string[]; commands: ReadonlyArray<z.infer<typeof commandSchema>>; exec: SandboxExec;
}): Promise<CheckResult[]> {
  const base = await realpath(root);
  const project = resolve(base, 'project');
  const home = resolve(base, 'home');
  await mkdir(resolve(home, 'tmp'), { recursive: true });
  const env = sandboxEnv(home);
  const hide = [project, base, root];
  const deadline = Date.now() + commandsBudgetMs;
  const items = [
    ...setup.map((run, index) => ({ id: `setup-${index + 1}`, name: `準備：${run}`, run, timeoutMs: setupTimeoutMs, setup: true })),
    // 設定 when 的指令（可勾選模組的檢查）只在該路徑存在時執行，與 studio check 相同
    ...commands.filter(command => !command.when || existsSync(resolve(project, command.when))).map(command => ({ id: command.id, name: command.name, run: command.run, timeoutMs: (command.timeoutSeconds ?? 600) * 1000, setup: false })),
  ];
  const results: CheckResult[] = [];
  let blocked = '';
  /** 在沙盒內以 sh 執行；沙盒或協定錯誤視為結束碼 -1。 */
  const shell = async (script: string, timeoutMs: number): Promise<SandboxResult> => {
    try { return await exec({ command: ['/bin/sh', '-c', script], cwd: project, writableRoots: [base], env, timeoutMs }); }
    catch (error) { return { exitCode: -1, stdout: '', stderr: error instanceof Error ? error.message : '沙盒執行失敗' }; }
  };
  for (const item of items) {
    const remaining = deadline - Date.now();
    if (blocked || remaining <= 0) {
      results.push({ id: item.id, name: item.name, status: 'skipped', durationMs: 0, detail: blocked || '超過試建總時限，未執行' });
      continue;
    }
    const started = Date.now();
    const program = programOf(item.run);
    if (program) {
      const probe = await shell(`command -v -- '${program}' >/dev/null 2>&1`, Math.min(probeTimeoutMs, remaining));
      if (probe.exitCode !== 0) {
        results.push({ id: item.id, name: item.name, status: 'unavailable', durationMs: Date.now() - started, detail: `執行環境沒有 ${program}，未執行` });
        continue;
      }
    }
    const result = await shell(item.run, Math.min(item.timeoutMs, deadline - Date.now()));
    const passed = result.exitCode === 0;
    results.push({ id: item.id, name: item.name, status: passed ? 'passed' : 'failed', durationMs: Date.now() - started, detail: passed ? '' : `結束碼 ${result.exitCode}\n${detailOf({ result, hide })}`.trim() });
    if (!passed && item.setup) blocked = `準備指令「${item.run}」失敗，未執行`;
  }
  return results;
}

/** 有失敗項目時丟出可回報給使用者的錯誤，列出失敗的項目與第一個失敗的輸出。 @param results 檢查結果。 */
export function assertChecksPassed(results: readonly CheckResult[]): void {
  const failed = results.filter(result => result.status === 'failed');
  if (!failed.length) return;
  throw new SafeError(`藍圖試建失敗（${failed.map(result => result.name).join('、')}）：${failed[0].detail}`);
}
