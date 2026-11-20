/** @file studio-kit 測試共用的子程序環境：執行 git 或打包後的 CLI 時，隔離開發者的全域與系統 git 設定（如 init.templateDir、core.hooksPath），並移除在 git hook 中執行測試時繼承的 GIT_DIR 等變數。只建立一個暫存的空設定檔，程序結束時刪除。 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** 放空白全域設定檔的暫存資料夾。 */
const directory = mkdtempSync(join(tmpdir(), 'studio-gitconfig-'));
/** 空白的全域 git 設定檔，取代開發者的 ~/.gitconfig。 */
const globalConfig = join(directory, 'gitconfig');
writeFileSync(globalConfig, '');
process.on('exit', () => { rmSync(directory, { recursive: true, force: true }); });

/** 會讓 git 操作到其他 repo 的繼承變數（例如在 pre-commit 中執行 npm test）。 */
const inherited = ['GIT_DIR', 'GIT_INDEX_FILE', 'GIT_WORK_TREE'];

/** 子程序使用的環境變數：關閉色碼、隔離 git 設定。 @returns 環境變數。 */
export function isolatedEnv(): NodeJS.ProcessEnv {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !inherited.includes(key)));
  return { ...env, NO_COLOR: '1', GIT_CONFIG_GLOBAL: globalConfig, GIT_CONFIG_NOSYSTEM: '1' };
}
