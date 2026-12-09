/** @file Codex app-server 子程序與沙盒指令共用的環境變數：只放執行需要的項目，不含 RUNNER_SECRET、API 或資料庫設定；沙盒內會卡住的功能在這裡統一關閉。 */

/**
 * 關閉 ASP.NET 的設定檔監看：macOS 沙盒內 FSEvents 會讓監看卡住，WebApplicationFactory 等待主機啟動逾時（實測 dotnet test 卡 5 分鐘後失敗）；
 * 改用輪詢並關閉重新載入。任務與試建都不需要在執行中重新載入設定檔。
 */
export const sandboxFileWatchEnv: Readonly<Record<string, string>> = {
  DOTNET_USE_POLLING_FILE_WATCHER: '1',
  ASPNETCORE_hostBuilder__reloadConfigOnChange: 'false',
  DOTNET_hostBuilder__reloadConfigOnChange: 'false',
};

/** 啟動 Codex app-server 的環境：Codex 任務在沙盒內執行的指令會繼承這些變數。 @param input Codex 狀態目錄與要沿用的主機環境。 @returns 環境變數。 */
export function codexEnv({ home, host }: { home: string; host: NodeJS.ProcessEnv }): NodeJS.ProcessEnv {
  return { PATH: host.PATH, HOME: home, CODEX_HOME: home, LANG: 'C.UTF-8', NODE_EXTRA_CA_CERTS: host.NODE_EXTRA_CA_CERTS, ...sandboxFileWatchEnv };
}
