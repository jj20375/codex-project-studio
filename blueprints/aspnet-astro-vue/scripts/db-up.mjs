/** @file 以建案時選的資料庫啟動本機開發用的資料庫容器（compose.<資料庫>.yaml），帳號密碼來自 .env.development-api.local；只操作本專案的 compose，不碰其他容器。 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

/** 本機設定檔：與 npm run dev:api 相同。 */
const envFile = '.env.development-api.local';
/** 支援的資料庫，對應根目錄的 compose.<資料庫>.yaml。 */
const engines = ['mariadb', 'postgresql', 'sqlserver'];

if (!existsSync(envFile)) {
  console.error(`找不到 ${envFile}，請先由 ${envFile}.example 複製並填入。`);
  process.exit(1);
}
const available = engines.filter(engine => existsSync(`compose.${engine}.yaml`));
/** 設定檔中的 Database__Engine：專案同時有多種資料庫的 compose 檔時用它決定。 */
const configured = readFileSync(envFile, 'utf8').match(/^\s*Database__Engine=\s*([a-z]+)\s*$/m)?.[1];
const engine = configured ?? (available.length === 1 ? available[0] : undefined);
if (!engine || !available.includes(engine)) {
  console.error(available.length === 0
    ? '找不到 compose.<資料庫>.yaml，這個專案沒有本機資料庫的設定。'
    : `有多種資料庫的設定（${available.join('、')}），請在 ${envFile} 設定 Database__Engine。`);
  process.exit(1);
}
const compose = ['compose', '-f', `compose.${engine}.yaml`, '--env-file', envFile];
const result = spawnSync('docker', [...compose, 'up', '-d', '--wait', 'db'], { stdio: 'inherit' });
if (result.status !== 0) process.exit(result.status ?? 1);
// SQL Server 映像不會自動建立應用帳號，由一次性的 db-init 建立（可重複執行）。
if (engine === 'sqlserver') {
  const init = spawnSync('docker', [...compose, '--profile', 'init', 'run', '--rm', 'db-init'], { stdio: 'inherit' });
  process.exit(init.status ?? 1);
}
