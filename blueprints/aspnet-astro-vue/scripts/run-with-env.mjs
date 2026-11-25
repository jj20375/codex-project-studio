/** @file 載入專案根目錄的 .env 後執行指定指令，讓 dotnet 與 EF Core 工具讀到連線字串；.env 不存在時直接執行，已存在的環境變數不會被覆蓋。 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** 專案根目錄的 .env 位置。 */
const envFile = fileURLToPath(new URL('../.env', import.meta.url));
const separator = process.argv.indexOf('--');
const [command, ...args] = separator < 0 ? [] : process.argv.slice(separator + 1);
if (!command) {
  console.error('用法：node scripts/run-with-env.mjs -- <指令> [參數…]');
  process.exit(2);
}
if (existsSync(envFile)) process.loadEnvFile(envFile);
const result = spawnSync(command, args, { stdio: 'inherit', shell: process.platform === 'win32' });
process.exit(result.status ?? 1);
