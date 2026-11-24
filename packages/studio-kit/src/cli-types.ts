/** @file studio 指令列共用的型別：解析後的參數與輸入輸出介面；不含執行邏輯。 */

/** 解析後的指令列參數。 */
export interface CliOptions {
  /** 要執行的子指令。 */ command: 'check' | 'lock' | 'new' | 'sync' | 'upgrade' | 'hook' | 'version' | 'help';
  /** 只檢查 git 變動的檔案。 */ changed: boolean;
  /** 輸出 JSON 報告。 */ json: boolean;
  /** check：只檢查 git 暫存區的檔案（pre-commit 使用）。 */ staged: boolean;
  /** hook：要執行的 hook 名稱。 */ hookName?: string;
  /** 是否執行規範宣告的外部指令。 */ commands: boolean;
  /** 工具錯誤時輸出堆疊。 */ debug: boolean;
  /** --root 指定的專案根目錄。 */ root?: string;
  /** new、sync、upgrade：確認寫入。 */ yes: boolean;
  /** new：列出範本。 */ list: boolean;
  /** new：範本代號、功能名稱與範本參數，依出現順序保留。 */ newArgs: string[];
  /** upgrade：來源資料夾（含 .studio）。 */ from?: string;
  /** upgrade：來源內容（規範與範本）的雜湊；與實際讀到的不同就拒絕，不寫入。 */ expectSource?: string;
  /** upgrade：允許來源版本不高於專案。 */ allowDowngrade: boolean;
  /** upgrade：只檢查有沒有待升級的變更、不寫入；沒有待升級結束碼 0、有待升級 1、錯誤 2，可放進排程或 CI。 */ checkOnly: boolean;
}

/** CLI 的輸入輸出，讓測試可以在同一個程序內執行。 */
export interface CliIo {
  /** 目前工作目錄，往上尋找專案根目錄的起點。 */ cwd: string;
  /** 寫出一般輸出。 */ stdout: (text: string) => void;
  /** 寫出錯誤訊息。 */ stderr: (text: string) => void;
  /** 是否輸出色碼。 */ color: boolean;
  /** 讀取標準輸入的全部內容；hook 讀取 Claude Code 傳入的 JSON。 */ readStdin?: () => string;
  /** 打包後 studio.mjs 自身的絕對路徑，由 bin.ts 以 import.meta.url 提供；以原始碼或在同一程序內執行時沒有，upgrade 會拒絕。 */ binaryPath?: string;
}
