/** @file 引擎各規則共用的型別；不含執行邏輯。 */
import type { RuleId } from './validation';

/** 一筆規範問題；有 exception 時代表已核准，不影響結束碼。 */
export interface Finding {
  /** 觸發的規則，用於排序、例外比對與輸出標籤。 */ rule: RuleId;
  /** 專案相對 POSIX 路徑。 */ path: string;
  /** 問題所在行，整份檔案或路徑層級的問題省略。 */ line?: number;
  /** 給 AI 與開發者看的修正說明。 */ message: string;
  /** 依賴邊界問題的來源分層，方便判斷是哪條限制。 */ layer?: string;
  /** 對應的核准例外。 */ exception?: { reason: string; approvedBy: string };
  /** warning 代表只提醒、不影響結束碼（例如單檔超過行數上限）；省略代表未通過。 */ severity?: 'warning';
}

/** 無法檢查的檔案，列出原因但不算失敗。 */
export interface Skipped {
  /** 專案相對路徑。 */ path: string;
  /** 略過原因，例如符號連結或超過 1 MiB。 */ reason: string;
}

/** 讀檔結果：成功回傳文字，無法檢查時回傳略過原因。 */
export type ReadResult = { text: string } | { skip: string };

/** 取得已讀入的檔案文字；無法讀取時回傳 undefined，原因由引擎記入略過清單。 */
export type TextOf = (path: string) => string | undefined;

/** 從使用者專案載入的 TypeScript 模組型別；工具本身不打包 TypeScript。 */
export type TypeScriptApi = typeof import('typescript');
