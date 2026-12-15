/** @file 執行規範宣告的外部檢查指令（eslint、dotnet format、ruff 等）；只收集輸出，逾時會終止整個子程序樹。 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { CommandResult } from './report';
import type { Command } from './validation';

/** JSON 報告保留的輸出末尾行數。 */
export const tailLines = 50;
/** 每個指令保留的輸出字元上限，避免大量輸出占滿記憶體。 */
const maxOutput = 256 * 1024;

/** 只保留文字的最後幾行，去掉結尾空白。 @param input 文字與行數。 @returns 末尾文字。 */
export function tail({ text, lines }: { text: string; lines: number }): string {
  return text.replace(/\s+$/, '').split(/\r?\n/).slice(-lines).join('\n');
}

/** 終止子程序及其衍生的所有程序。 @param pid shell 程序代號。 */
function killTree(pid: number) {
  if (process.platform === 'win32') {
    spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    return;
  }
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    // 程序已結束。
  }
}

/** 以作業系統預設 shell 執行一個指令。 @param input 指令設定與專案根目錄。 @returns 執行結果。 */
export function runCommand({ command, root }: { command: Command; root: string }): Promise<CommandResult> {
  const started = performance.now();
  return new Promise(done => {
    let output = '';
    let timedOut = false;
    let settled = false;
    const child = spawn(command.run, {
      cwd: resolve(root, command.cwd ?? '.'),
      shell: true,
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    // 由串流解碼，避免多位元組字元（如中文）被切在兩個區塊之間而變成亂碼。
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    const collect = (chunk: string) => { output = (output + chunk).slice(-maxOutput); };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    // 子程序在獨立的程序群組中執行，Ctrl-C 與 SIGTERM 不會自動傳給它；收到中斷時先終止子程序樹，再重送訊號讓 studio 以預設行為結束。
    const interrupt = (signal: NodeJS.Signals) => {
      if (child.pid) killTree(child.pid);
      cleanup();
      process.kill(process.pid, signal);
    };
    const onSigint = () => interrupt('SIGINT');
    const onSigterm = () => interrupt('SIGTERM');
    process.once('SIGINT', onSigint);
    process.once('SIGTERM', onSigterm);
    /** 移除中斷處理器；每個結束路徑都必須呼叫，避免處理器累積。 */
    function cleanup() {
      process.removeListener('SIGINT', onSigint);
      process.removeListener('SIGTERM', onSigterm);
    }
    const timer = setTimeout(() => {
      timedOut = true;
      if (child.pid) killTree(child.pid);
      // 逃出程序群組的後代可能一直占住管線使 close 不觸發，因此逾時後直接結束，不等待 close。
      child.stdout.destroy();
      child.stderr.destroy();
      finish({ status: 'timeout', exitCode: null });
    }, command.timeoutSeconds * 1000);
    const finish = ({ status, exitCode }: { status: CommandResult['status']; exitCode: number | null }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      done({ id: command.id, name: command.name, run: command.run, status, exitCode, durationMs: Math.round(performance.now() - started), outputTail: tail({ text: output, lines: tailLines }) });
    };
    child.on('error', () => finish({ status: 'not-found', exitCode: null }));
    child.on('close', code => {
      if (timedOut) finish({ status: 'timeout', exitCode: code });
      else if (code === 0) finish({ status: 'passed', exitCode: 0 });
      else if (code === 127 || code === 9009) finish({ status: 'not-found', exitCode: code });
      else finish({ status: 'failed', exitCode: code });
    });
  });
}

/** 依序執行指令；--changed 模式只執行標記 changed 的項目，設定 when 的指令只在該路徑存在時執行。 @param input 指令清單、專案根目錄與模式。 @returns 每個指令的結果。 */
export async function runCommands({ commands, root, changedMode }: { commands: readonly Command[]; root: string; changedMode: boolean }): Promise<CommandResult[]> {
  const results: CommandResult[] = [];
  for (const command of commands) {
    if (command.when && !existsSync(resolve(root, command.when))) continue;
    if (!changedMode || command.changed) results.push(await runCommand({ command, root }));
  }
  return results;
}
