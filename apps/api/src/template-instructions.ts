/** @file 建立新專案模式的開發者指示；純函式，不讀取設定或資料庫，方便單元測試。 */
import { resolveDataModel, type Capability, type CapabilityStatus, type ResolvedDataTable } from './capability-catalog';

/** 建立聊天時保存的能力選擇，已還原為目錄項目。 */
export interface InstructionSelection {
  /** 解析當時的能力目錄版本。 */ catalogVersion: string;
  /** 解析當時的範本設定版本。 */ templateVersion: number;
  /** 最終啟用的能力，含規範條文與驗證項目。 */ capabilities: Capability[];
  /** 建立時指定的專案存放位置；沒有指定為 undefined。 */ destination?: { parent: string; name: string };
}
/** 使用者建立時指定存放位置才有的指示；位置只用於告知，寫入主機仍須使用者按「匯出專案」確認。 @param selection 聊天的建立快照。 @returns 指示行，沒有指定位置時為空。 */
export function destinationLines(selection: { destination?: { parent: string; name: string } }): string[] {
  const { destination } = selection;
  if (!destination) return [];
  return [`使用者指定專案完成後存放在 ${destination.parent}/${destination.name}；完成後請告知使用者按右上角「匯出專案」即可寫入這個位置（位置已預填）。不要引導使用者去工作區的 .runtime 目錄找專案，也不要自行寫入主機。`];
}
/** 讓模型知道每項能力的實際交付程度，不把只有規範的項目說成已有現成模組。 */
const statusNotes: Record<CapabilityStatus, string> = {
  planned: '規劃中，尚無共同規範：先向使用者確認需求並提出設計，不可宣稱已有標準實作',
  rules_ready: '僅規範就緒：依下列規範自行實作並驗證，沒有現成的程式模組可複製',
  template_pending: '程式範本待驗證：可參考範本實作，但要重新驗證',
  ready: '可建立：有通過驗證的模組',
};
/** 把一張標準資料表寫成一行指示：表名、用途、欄位（型別與可否為空）與唯一鍵。 @param table 已展開的資料表。 @returns 指示行。 */
export function describeTable(table: ResolvedDataTable): string {
  const columns = table.columns.map(column => `${column.name} ${column.type}${column.nullable ? ' 可為空' : ''}（${column.comment}）`).join('、');
  const unique = table.unique?.length ? `；唯一鍵 ${table.unique.map(keys => `(${keys.join(', ')})`).join('、')}` : '';
  return `${table.extend ? '補欄位' : '資料表'} ${table.name}（${table.comment}）：${columns}${unique}`;
}
/** 把勾選結果轉成指示段落。 @param selection 能力選擇。 @returns 指示行。 */
function selectionLines(selection: InstructionSelection): string[] {
  /** 代號與版本寫入新專案的 AGENTS.md，供接手者辨識採用的規範。 */
  const ids = selection.capabilities.map(item => item.id).join('、');
  /** 依最終組合展開的標準資料表，例如啟用多組織時已加上 tenant_id。 */
  const dataModel = resolveDataModel({ items: selection.capabilities, selected: selection.capabilities.map(item => item.id) });
  return [
    `使用者已在建立畫面勾選能力（能力目錄 ${selection.catalogVersion}，範本設定第 ${selection.templateVersion} 版）。只建立下列能力；未列出的模組不要建立，使用者想增減時請他明確說明。`,
    '範本的 AGENTS.md 與下列規範衝突時，先向使用者指出差異並請他決定，不要自行混用兩套做法。',
    ...selection.capabilities.flatMap(item => [`■ ${item.name}（${item.id}；${statusNotes[item.status]}）`, ...item.rules.map(rule => `  - ${rule}`), ...(dataModel.get(item.id) ?? []).map(table => `  - 標準${describeTable(table)}`), ...item.verification.map(check => `  - 驗證：${check}`)]),
    `在 project/AGENTS.md 新增「範本與能力」一節，記錄範本名稱、範本設定版本 ${selection.templateVersion}、能力目錄版本 ${selection.catalogVersion} 與能力代號：${ids}。`,
    '交付時逐項回報上列驗證的結果（通過、失敗、略過及原因）；尚未實作或無法驗證的能力要明說，不可寫成已完成。',
  ];
}
/** 產生注入 developerInstructions 的範本流程。 @param input 範本名稱、此聊天的唯讀連接，以及建立時的能力選擇（舊聊天沒有）。 @returns 多行指示。 */
export function templateInstructions({ name, connectionId, selection }: { name: string; connectionId: string; selection?: InstructionSelection }): string {
  /** 範本名稱由使用者輸入，移除換行避免偽造指示行。 */
  const safeName = name.replace(/[\r\n]+/g, ' ').slice(0, 100);
  return [
    `本聊天是「建立新專案」模式，參考範本「${safeName}」（local_files connectionId=${connectionId}，唯讀）。`,
    '請依序進行：',
    '1. 先用 local_files action=read 讀取範本根目錄的 AGENTS.md，再用 action=tree 取得範本結構。AGENTS.md 是新專案必須遵守的開發規範。',
    selection
      ? '2. 向使用者確認新專案名稱（小寫英數與連字號）與用途；功能模組以下方的勾選結果為準。資訊不足時提問，不要自行假設業務需求。'
      : '2. 向使用者確認新專案名稱（小寫英數與連字號）、用途與需要的功能模組；資訊不足時提問，不要自行假設業務需求。',
    '3. 提出新專案的資料夾樹與檔案清單，說明與範本不同之處，等待使用者明確同意後才建立任何檔案。',
    '4. 只在工作區的 project/ 目錄建立新專案。沿用範本的資料夾結構、檔案命名、設定檔與指令名稱；不要複製範本中的業務功能程式碼、.env、資料庫資料或建置產物。',
    '5. 在 project/AGENTS.md 寫入沿用自範本的規範，並在最後新增「本專案」一節，記錄專案用途與特有規則。',
    '6. 建立後執行可用的安裝、型別檢查、建置與測試指令，把結果與下一步寫入 PROGRESS.md。',
    '7. 完成後告訴使用者可以按「匯出專案」把 project/ 複製到主機。',
    ...(selection ? selectionLines(selection) : []),
    ...(selection ? destinationLines(selection) : []),
  ].join('\n');
}
