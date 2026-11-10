/** @file 建立新專案模式的開發者指示；純函式，不讀取設定或資料庫，方便單元測試。 */

/** 產生注入 developerInstructions 的範本流程。 @param input 範本名稱與此聊天的唯讀連接。 @returns 多行指示。 */
export function templateInstructions({ name, connectionId }: { name: string; connectionId: string }): string {
  /** 範本名稱由使用者輸入，移除換行避免偽造指示行。 */
  const safeName = name.replace(/[\r\n]+/g, ' ').slice(0, 100);
  return [
    `本聊天是「建立新專案」模式，參考範本「${safeName}」（local_files connectionId=${connectionId}，唯讀）。`,
    '請依序進行：',
    '1. 先用 local_files action=read 讀取範本根目錄的 AGENTS.md，再用 action=tree 取得範本結構。AGENTS.md 是新專案必須遵守的開發規範。',
    '2. 向使用者確認新專案名稱（小寫英數與連字號）、用途與需要的功能模組；資訊不足時提問，不要自行假設業務需求。',
    '3. 提出新專案的資料夾樹與檔案清單，說明與範本不同之處，等待使用者明確同意後才建立任何檔案。',
    '4. 只在工作區的 project/ 目錄建立新專案。沿用範本的資料夾結構、檔案命名、設定檔與指令名稱；不要複製範本中的業務功能程式碼、.env、資料庫資料或建置產物。',
    '5. 在 project/AGENTS.md 寫入沿用自範本的規範，並在最後新增「本專案」一節，記錄專案用途與特有規則。',
    '6. 建立後執行可用的安裝、型別檢查、建置與測試指令，把結果與下一步寫入 PROGRESS.md。',
    '7. 完成後告訴使用者可以按「匯出專案」把 project/ 複製到主機。',
  ].join('\n');
}
