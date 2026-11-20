/** @file 提供 studio 工具版本（打包時由 esbuild 注入，直接以原始碼執行時使用開發版本號）與 Node 版本檢查的結束碼；不依賴其他模組，讓進入點在載入 CLI 前就能判斷。 */
declare const STUDIO_VERSION: string | undefined;

/** 工具版本，寫入 lock.json 與輸出標題，讓使用者知道結果由哪一版工具產生。 */
export const toolVersion: string = typeof STUDIO_VERSION === 'string' ? STUDIO_VERSION : '0.0.0-dev';

/** 需要的最低 Node.js 主版本。 */
export const minimumNodeMajor = 24;

/** Node 版本不足時的結束碼：hook 回 1（工具錯誤、不擋 Claude Code），否則每次編輯都會被擋下、Stop 也會無限重試；其他指令回 2。 @param input Node 主版本與不含 node、腳本路徑的參數。 @returns 結束碼；版本足夠時為 null。 */
export function versionGateExitCode({ major, argv }: { major: number; argv: readonly string[] }): 1 | 2 | null {
  if (major >= minimumNodeMajor) return null;
  return argv[0] === 'hook' ? 1 : 2;
}
