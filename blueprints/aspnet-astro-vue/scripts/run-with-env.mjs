/** @file 載入指定的環境變數檔後執行指令，讓 dotnet、EF Core 工具與前端開發伺服器讀到設定；檔案不存在時略過，已存在的環境變數不會被覆蓋。本機開發的檔名為 .env.<模式>-<應用>.local（例如 .env.development-api.local），部署用 deploy/.env.<環境>。 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** 專案根目錄；環境變數檔路徑相對於這裡。 */
const root = fileURLToPath(new URL('..', import.meta.url));
const separator = process.argv.indexOf('--');
/** 依序載入的環境變數檔；同名變數以先載入的為準。 */
const envFiles = separator < 0 ? [] : process.argv.slice(2, separator);
const [command, ...args] = separator < 0 ? [] : process.argv.slice(separator + 1);
if (!envFiles.length || !command) {
  console.error('用法：node scripts/run-with-env.mjs <環境變數檔> [更多環境變數檔…] -- <指令> [參數…]');
  process.exit(2);
}
for (const envFile of envFiles) {
  const path = resolve(root, envFile);
  if (existsSync(path)) process.loadEnvFile(path);
}
const result = spawnSync(command, args, { stdio: 'inherit', shell: process.platform === 'win32' });
process.exit(result.status ?? 1);
