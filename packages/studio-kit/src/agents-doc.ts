/** @file 由規範與範本產生 AGENTS.md、CLAUDE.md 管理區塊的內容；純函式，同一份輸入輸出逐字相同，不含區塊標記。 */
import { describeParam } from './new-report';
import type { Conventions, NamingRule, Recipe } from './validation';

/** 開發準則中的一張標準資料表。 */
type DataTable = NonNullable<Conventions['guidelines'][number]['dataModel']>[number];

/** 把多行文字收成一行，避免破壞 Markdown 清單。 @param text 規範中的文字。 @returns 單行文字。 */
const oneLine = (text: string) => text.replace(/\s*\r?\n\s*/g, ' ');
/** 以反引號包住路徑、glob 或指令，避免被 Markdown 解讀。 @param text 原文。 @returns 程式碼樣式文字。 */
const code = (text: string) => `\`${oneLine(text)}\``;

/** 命名規則沒有自訂訊息時的預設說明。 @param rule 命名規則。 @returns 說明文字。 */
function namingDefault(rule: NamingRule): string {
  return [rule.style && `須使用 ${rule.style}`, rule.pattern && `須符合 /${rule.pattern}/`].filter(Boolean).join(' 且 ');
}

/** 一張標準資料表寫成一行：表名、用途、欄位（型別與可否為空）與唯一鍵；欄位說明由規範提供，這裡只負責排版。 @param table 標準資料表。 @returns 單行文字。 */
function describeTable(table: DataTable): string {
  const columns = table.columns.map(column => `${code(column.name)} ${column.type}${column.nullable ? ' 可為空' : ''}（${oneLine(column.comment)}）`).join('、');
  const unique = table.unique?.length ? `；唯一鍵 ${table.unique.map(keys => code(`(${keys.join(', ')})`)).join('、')}` : '';
  return `標準${table.extend ? '補欄位' : '資料表'} ${code(table.name)}（${oneLine(table.comment)}）：${columns}${unique}`;
}

/** 產生 AGENTS.md 管理區塊的內容；各段只在規範有對應內容時出現。 @param input 規範與可用範本。 @returns 不含標記與結尾換行的 Markdown。 */
export function renderAgentsBody({ conventions, recipes }: { conventions: Conventions; recipes: readonly Recipe[] }): string {
  const lines: string[] = [`## 專案規範（${conventions.name} ${conventions.version}）`];
  /** 加入一段；沒有內容時整段省略。 */
  const section = ({ title, items }: { title: string; items: string[] }) => {
    if (items.length) lines.push('', `### ${title}`, ...items);
  };
  section({ title: '開發流程', items: [
    ...(recipes.length ? ['- 新增功能前先執行 `node .studio/studio.mjs new --list`；有合適範本就用 `node .studio/studio.mjs new <範本> <名稱> --yes` 產生'] : []),
    '- 修改完成後執行 `node .studio/studio.mjs check`，結束碼為 0 才算完成',
    '- 不可修改 `.studio/` 內的檔案；規範需要調整時請告知負責人',
    ...(conventions.sync?.claudeHooks ? ['- 編輯檔案後與結束回合前，studio 會自動檢查規範；被擋下時請依回報的問題修正後再繼續'] : []),
  ] });
  section({ title: '說明', items: conventions.description ? [oneLine(conventions.description)] : [] });
  section({ title: '開發準則', items: conventions.guidelines.flatMap(guideline => [
    `- ${oneLine(guideline.name)}`,
    ...guideline.rules.map(rule => `  - ${oneLine(rule)}`),
    ...(guideline.dataModel ?? []).map(table => `  - ${describeTable(table)}`),
    ...guideline.verification.map(check => `  - 驗證：${oneLine(check)}`),
  ]) });
  section({ title: '分層', items: Object.entries(conventions.layers).flatMap(([name, layer]) => [
    `- ${name}（${layer.include.map(code).join('、')}）：${oneLine(layer.description)}`,
    ...conventions.boundaries.filter(boundary => boundary.from === name).map(boundary => `  - 不可引用 ${boundary.forbid.join('、')}：${oneLine(boundary.message)}`),
  ]) });
  section({ title: '命名', items: conventions.naming.map(rule => `- ${code(rule.include)}${rule.target === 'directory' ? '（資料夾）' : ''}：${oneLine(rule.message ?? namingDefault(rule))}`) });
  section({ title: '檔頭', items: conventions.headers.map(rule => `- ${code(rule.include)}：${oneLine(rule.message)}`) });
  section({ title: '禁止寫法', items: conventions.content.map(rule => `- ${code(rule.include)}：${oneLine(rule.message)}`) });
  const { 'block-comments': blockComments, ddl, 'file-length': fileLength, deploy } = conventions.adapters;
  section({ title: '其他自動檢查', items: [
    ...(blockComments ? [`- ${blockComments.include.map(code).join('、')}：多行區塊註解內不可出現 \`*/\`（例如 glob 的 \`**/\`），會提早閉合註解讓建置失敗；改用 \`//\` 註解`] : []),
    ...(ddl ? [`- ${ddl.include.map(code).join('、')}：資料表與欄位都要有繁中註解（MariaDB COMMENT、PostgreSQL COMMENT ON、SQL Server MS_Description；EF Core 寫 HasComment）、名稱為 snake_case、每張表有 \`created_at\` 與 \`updated_at\`、時間欄位為 6 位小數的 UTC 型別（DATETIME(6)、timestamptz、datetime2(6)），軟刪除只用 \`deleted_at\``] : []),
    ...(deploy ? [`- ${code(`${deploy.dir.replace(/\/+$/, '')}/`)}：部署腳本 .sh 與 .ps1 成對${deploy.scripts.length ? `（必備：${deploy.scripts.join('、')}）` : ''}${deploy.environments.length ? `，每個環境（${deploy.environments.join('、')}）附 \`.env.<環境>.example\`` : ''}；範本的密碼與金鑰留空或寫 change-me 開頭的範例值，真正的 \`.env.<環境>\` 不進版控；.sh 用 LF 換行，.ps1 存成 UTF-8 BOM`] : []),
    ...(fileLength ? [`- ${fileLength.include.map(code).join('、')}：單一程式檔原則上不超過 ${fileLength.maxLines} 行，超過時警告（不影響結果）`] : []),
  ] });
  section({ title: '必要檔案與資料夾', items: [
    ...conventions.required.files.map(path => `- ${code(path)}`),
    ...conventions.required.directories.map(path => `- ${code(`${path.replace(/\/+$/, '')}/`)}`),
  ] });
  section({ title: '固定檔（不可修改）', items: conventions.fixed.map(path => `- ${code(path)}`) });
  section({ title: '可用範本', items: recipes.flatMap(recipe => [
    `- ${recipe.id}：${oneLine(recipe.name)}`,
    ...Object.entries(recipe.params).map(([key, param]) => `  - ${oneLine(describeParam({ key, param }))}`),
  ]) });
  section({ title: '檢查指令', items: conventions.commands.map(command => `- ${oneLine(command.name)}：${code(command.run)}`) });
  return lines.join('\n');
}

/** 產生 CLAUDE.md 管理區塊的內容：只有一行引用 AGENTS.md。AGENTS.md 是唯一的規範來源，Claude Code 與 Codex 讀同一份規則，hook 的說明也寫在 AGENTS.md。 @returns 不含標記與結尾換行的 Markdown。 */
export function renderClaudeBody(): string {
  return '@AGENTS.md';
}
