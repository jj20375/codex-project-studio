/** @file 檔案服務進入點：讀設定、建立儲存、載入存在的可選模組（例如分段上傳）、開始監聽並定期清理；收到停止訊號時等進行中的請求結束再離開。 */
import { runCleanup } from './cleanup.ts';
import { loadConfig } from './config.ts';
import { createMediaServer, loadModules } from './server.ts';
import { createStorage } from './storage.ts';

const config = loadConfig();
const storage = await createStorage(config);
const modules = await loadModules();
const { server, ctx } = createMediaServer({ config, storage, modules });
const timer = setInterval(() => void runCleanup({ ctx, modules }), config.cleanupIntervalMs);
timer.unref();
server.listen(config.port, config.host, () => {
  const names = modules.map(module => module.name).join('、') || '無';
  console.log(`[media-server] 已啟動：${config.host}:${config.port}，儲存 ${config.storage}，可選模組：${names}`);
  void runCleanup({ ctx, modules });
});

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    clearInterval(timer);
    server.close(() => process.exit(0));
    // 大檔上傳可能遲遲不結束，最多等 30 秒
    setTimeout(() => process.exit(0), 30_000).unref();
  });
}
