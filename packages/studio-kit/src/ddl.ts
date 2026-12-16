/** @file 資料庫結構檢查：讀 SQL 檔的 CREATE TABLE／ALTER TABLE 與 EF Core migration 的 CreateTable／AddColumn／AlterColumn，檢查資料表與欄位都有註解（MariaDB COMMENT、PostgreSQL COMMENT ON、SQL Server sp_addextendedproperty、EF Core comment）、名稱為 snake_case、每張表有 created_at 與 updated_at、時間欄位為 6 位小數的 UTC 型別，以及軟刪除不用 is_deleted。只做文字層級的解析，不連線資料庫；純函式，只比對呼叫端提供的檔案文字。 */
import { globMatcher } from './glob';
import type { Finding, TextOf } from './types';
import type { DdlAdapter } from './validation';

/** 支援的資料庫語法；無法判斷時為 unknown（時間型別接受三種資料庫的寫法）。 */
export type SqlDialect = 'mariadb' | 'postgresql' | 'sqlserver' | 'unknown';

/** 同一檔案最多回報的筆數。 */
const maxFindingsPerFile = 50;
/** 資料表與欄位名稱的格式，與能力目錄的命名規範一致。 */
const snakeCase = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/;
/** 時間點欄位：以 _at 結尾，截止時間可用 _until 結尾。 */
const timeColumn = /_(?:at|until)$/;
/** 每張表都必須有的時間欄位。 */
const timestampColumns = ['created_at', 'updated_at'];
/** CREATE TABLE 本體中不是欄位定義的項目（索引、鍵與限制）。 */
const constraintWords = new Set(['PRIMARY', 'KEY', 'INDEX', 'UNIQUE', 'CONSTRAINT', 'FOREIGN', 'FULLTEXT', 'SPATIAL', 'CHECK', 'PERIOD']);

/** 各資料庫的時間點型別（去掉空白、轉小寫後比對）：都是 6 位小數；PostgreSQL 的 timestamptz 預設就是 6 位。 */
const timeTypes: Record<Exclude<SqlDialect, 'unknown'>, string[]> = {
  mariadb: ['datetime(6)'],
  postgresql: ['timestamp(6)withtimezone', 'timestamptz(6)', 'timestampwithtimezone', 'timestamptz'],
  sqlserver: ['datetime2(6)'],
};
/** 訊息中顯示的應有時間型別。 */
const timeLabels: Record<SqlDialect, string> = {
  mariadb: 'DATETIME(6)',
  postgresql: 'timestamp(6) with time zone（timestamptz）',
  sqlserver: 'datetime2(6)',
  unknown: 'DATETIME(6)（PostgreSQL 為 timestamptz、SQL Server 為 datetime2(6)）',
};
/** 訊息中顯示的註解寫法。 */
const commentLabels: Record<SqlDialect, string> = {
  mariadb: 'COMMENT',
  postgresql: 'COMMENT ON',
  sqlserver: 'MS_Description 註解（sp_addextendedproperty）',
  unknown: 'COMMENT',
};

/** 解析出的一個欄位。 */
interface ColumnInfo {
  /** 欄位名稱（已去掉反引號）。 */ name: string;
  /** 資料庫型別原文；EF Core 沒有寫出型別時為 null。 */ type: string | null;
  /** 是否寫了註解。 */ hasComment: boolean;
  /** 在檔案中的位置，用於換算行號。 */ index: number;
}

/** 收集問題並換算行號；超過上限後不再加入。 */
class Collector {
  /** 已收集的問題。 */ readonly findings: Finding[] = [];
  /** 這個檔案的資料庫語法，決定時間型別與訊息中的寫法。 */ dialect: SqlDialect = 'unknown';
  /** 每行起點的位置，供二分搜尋換算行號。 */ private readonly lineStarts: number[] = [0];

  /** @param input 檔案路徑與內容。 */
  constructor(private readonly input: { path: string; source: string }) {
    for (let index = 0; index < input.source.length; index++) if (input.source[index] === '\n') this.lineStarts.push(index + 1);
  }

  /** 加入一筆問題。 @param input 位置與訊息。 */
  add({ index, message }: { index: number; message: string }) {
    if (this.findings.length >= maxFindingsPerFile) return;
    let low = 0;
    let high = this.lineStarts.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (this.lineStarts[middle] <= index) low = middle;
      else high = middle - 1;
    }
    this.findings.push({ rule: 'ddl', path: this.input.path, line: low + 1, message });
  }
}

/** 檢查一個欄位的名稱、註解、時間型別與軟刪除寫法。 @param input 收集器、表名與欄位。 */
function checkColumn({ collector, table, column }: { collector: Collector; table: string; column: ColumnInfo }) {
  const where = `${table}.${column.name}`;
  if (!snakeCase.test(column.name)) collector.add({ index: column.index, message: `欄位名稱 ${where} 須為 snake_case` });
  if (!column.hasComment) collector.add({ index: column.index, message: `欄位 ${where} 缺少 ${commentLabels[collector.dialect]}；每個欄位都要以繁體中文說明業務意義、單位與可為空的條件` });
  if (column.name === 'is_deleted') collector.add({ index: column.index, message: `欄位 ${where}：軟刪除只用 deleted_at（NULL 代表未刪除），需要時加 deleted_by，不用 is_deleted` });
  if (column.type && timeColumn.test(column.name) && !acceptedTimeTypes(collector.dialect).includes(column.type.replace(/[\s[\]"]+/g, '').toLowerCase())) {
    collector.add({ index: column.index, message: `時間欄位 ${where} 須為 ${timeLabels[collector.dialect]} 並存 UTC，目前是 ${column.type}` });
  }
}

/** 資料庫可接受的時間型別；語法不明時三種都接受。 @param dialect 資料庫語法。 @returns 正規化後的型別清單。 */
function acceptedTimeTypes(dialect: SqlDialect): string[] {
  return dialect === 'unknown' ? Object.values(timeTypes).flat() : timeTypes[dialect];
}

/** 檢查一張新建資料表的表名、表註解與必要的時間欄位，再逐欄檢查。 @param input 收集器、表名、位置、是否有表註解與欄位。 */
function checkTable({ collector, table, index, hasComment, columns }: { collector: Collector; table: string; index: number; hasComment: boolean; columns: ColumnInfo[] }) {
  if (!snakeCase.test(table)) collector.add({ index, message: `資料表名稱 ${table} 須為 snake_case 複數` });
  if (!hasComment) collector.add({ index, message: `資料表 ${table} 缺少 ${commentLabels[collector.dialect]}；每張資料表都要以繁體中文說明用途` });
  const names = new Set(columns.map(column => column.name));
  const missing = timestampColumns.filter(name => !names.has(name));
  if (missing.length) collector.add({ index, message: `資料表 ${table} 缺少 ${missing.join('、')}；每張表都要有 created_at 與 updated_at（${timeLabels[collector.dialect]}、UTC）` });
  for (const column of columns) checkColumn({ collector, table, column });
}

// ---------- SQL ----------

/**
 * 由 SQL 原文判斷資料庫語法：反引號為 MariaDB；sp_addextendedproperty、GO 分隔行、NVARCHAR、IDENTITY(、datetime2 為 SQL Server；
 * COMMENT ON、timestamptz、with time zone、GENERATED … AS IDENTITY、BIGSERIAL 為 PostgreSQL；都沒有時當成 MariaDB（預設資料庫）。
 * @param source SQL 原文。
 * @returns 資料庫語法。
 */
export function detectSqlDialect(source: string): Exclude<SqlDialect, 'unknown'> {
  if (source.includes('`')) return 'mariadb';
  if (/\bsp_addextendedproperty\b|^\s*GO\s*$|\bNVARCHAR\b|\bIDENTITY\s*\(|\bdatetime2\b|\[dbo\]/im.test(source)) return 'sqlserver';
  if (/\bCOMMENT\s+ON\b|\btimestamptz\b|\bwith\s+time\s+zone\b|\bGENERATED\s+(?:ALWAYS|BY\s+DEFAULT)\s+AS\s+IDENTITY\b|\bBIGSERIAL\b/i.test(source)) return 'postgresql';
  return 'mariadb';
}

/**
 * 把 SQL 的註解換成空白、字串內容換成底線，保留換行與引號，讓後續以逗號、括號切割時不受字串與註解影響，位置也不變。
 * MariaDB 的雙引號是字串、# 是註解；PostgreSQL 與 SQL Server 的雙引號是識別字（保留原文），# 不是註解（SQL Server 的暫存表以 # 開頭）。
 * @param source SQL 原文。
 * @param dialect 資料庫語法，預設 MariaDB。
 * @returns 與原文等長的遮罩文字。
 */
export function maskSql(source: string, dialect: SqlDialect = 'mariadb'): string {
  const mysql = dialect === 'mariadb' || dialect === 'unknown';
  const output = source.split('');
  let index = 0;
  while (index < source.length) {
    const char = source[index];
    const next = source[index + 1];
    if ((char === '-' && next === '-') || (mysql && char === '#')) {
      while (index < source.length && source[index] !== '\n') output[index++] = ' ';
      continue;
    }
    if (char === '/' && next === '*') {
      const end = source.indexOf('*/', index + 2);
      const stop = end < 0 ? source.length : end + 2;
      for (; index < stop; index++) if (source[index] !== '\n') output[index] = ' ';
      continue;
    }
    if (char === "'" || (mysql && char === '"')) {
      index++;
      while (index < source.length) {
        const current = source[index];
        // 反斜線跳脫與連續兩個引號（'it''s'）都算字串內容
        const escaped = current === '\\' || (current === char && source[index + 1] === char);
        if (current === char && !escaped) break;
        const width = escaped ? 2 : 1;
        for (let offset = 0; offset < width && index < source.length; offset++, index++) if (source[index] !== '\n') output[index] = '_';
      }
      index++;
      continue;
    }
    index++;
  }
  return output.join('');
}

/** 從左括號找到對應的右括號。 @param input 文字與左括號位置。 @returns 右括號位置；找不到時為 -1。 */
function closingParen({ text, open }: { text: string; open: number }): number {
  let depth = 0;
  for (let index = open; index < text.length; index++) {
    if (text[index] === '(') depth++;
    else if (text[index] === ')' && --depth === 0) return index;
  }
  return -1;
}

/** 以最外層的逗號切割。 @param input 文字與它在檔案中的起點。 @returns 每段文字與起點（已略過開頭空白）。 */
function splitTopLevel({ text, offset }: { text: string; offset: number }): Array<{ text: string; index: number }> {
  const parts: Array<{ text: string; index: number }> = [];
  let depth = 0;
  let start = 0;
  const push = (end: number) => {
    const raw = text.slice(start, end);
    const lead = raw.length - raw.trimStart().length;
    if (raw.trim()) parts.push({ text: raw.trim(), index: offset + start + lead });
  };
  for (let index = 0; index < text.length; index++) {
    if (text[index] === '(') depth++;
    else if (text[index] === ')') depth--;
    else if (text[index] === ',' && depth === 0) {
      push(index);
      start = index + 1;
    }
  }
  push(text.length);
  return parts;
}

/** 識別字：反引號、雙引號、中括號或一般名稱。 */
const identifierPart = '(?:`[^`]+`|"[^"]+"|\\[[^\\]]+\\]|[A-Za-z_][\\w$]*)';
/** 可帶資料庫或 schema 前綴的識別字。 */
const qualifiedIdentifier = `(${identifierPart}(?:\\s*\\.\\s*${identifierPart})*)`;

/** 去掉識別字的反引號、雙引號、中括號與資料庫或 schema 前綴（db.table、dbo.users 取最後一段）。 @param name 原文。 @returns 名稱。 */
function bareName(name: string): string {
  const parts = name.match(/`[^`]+`|"[^"]+"|\[[^\]]+\]|[^.\s]+/g) ?? [name];
  return (parts.pop() ?? name).replace(/^[`"[]|[`"\]]$/g, '');
}

/** 敘述的結尾：分號，或下一行開頭的 GO 與新敘述（SQL Server 腳本常省略分號）。 @param input 遮罩文字與起點。 @returns 結尾位置。 */
function statementEnd({ masked, start }: { masked: string; start: number }): number {
  const semicolon = masked.indexOf(';', start);
  const next = /\n\s*(?:GO|CREATE|ALTER|EXEC|EXECUTE|COMMENT|INSERT|UPDATE|DELETE|DROP|DECLARE|IF|BEGIN|USE|PRINT)\b/gi;
  next.lastIndex = start;
  const keyword = next.exec(masked);
  const candidates = [semicolon, keyword?.index ?? -1].filter(index => index >= 0);
  return candidates.length ? Math.min(...candidates) : masked.length;
}

/**
 * 收集以獨立敘述寫的註解：PostgreSQL 的 COMMENT ON TABLE／COLUMN，以及 SQL Server 以 sp_addextendedproperty 寫入的 MS_Description。
 * @param input 遮罩文字與原文。
 * @returns 有註解的「表名」與「表名.欄位」（小寫）。
 */
function separateComments({ masked, source }: { masked: string; source: string }): Set<string> {
  const result = new Set<string>();
  const commentOn = new RegExp(`\\bCOMMENT\\s+ON\\s+(TABLE|COLUMN)\\s+${qualifiedIdentifier}\\s+IS\\s+(?:E?')`, 'gi');
  for (const match of masked.matchAll(commentOn)) {
    const parts = (match[2].match(/`[^`]+`|"[^"]+"|\[[^\]]+\]|[^.\s]+/g) ?? []).map(bareName);
    const key = match[1].toUpperCase() === 'TABLE' ? parts.at(-1) : parts.slice(-2).join('.');
    if (key) result.add(key.toLowerCase());
  }
  for (const match of masked.matchAll(/\bsp_addextendedproperty\b/gi)) {
    const start = (match.index ?? 0) + match[0].length;
    const end = statementEnd({ masked, start });
    const text = source.slice(start, end);
    const strings = [...text.matchAll(/(@\w+\s*=\s*)?N?'((?:[^']|'')*)'/g)].map(item => ({ name: item[1]?.replace(/[\s=@]/g, '').toLowerCase(), value: item[2] }));
    const named = new Map(strings.filter(item => item.name).map(item => [item.name!, item.value]));
    const positional = strings.filter(item => !item.name).map(item => item.value);
    const read = (name: string, position: number) => named.get(name) ?? positional[position];
    if ((read('name', 0) ?? '').toLowerCase() !== 'ms_description') continue;
    const table = read('level1name', 5);
    const column = (read('level2type', 6) ?? '').toUpperCase() === 'COLUMN' ? read('level2name', 7) : undefined;
    if (table) result.add((column ? `${table}.${column}` : table).toLowerCase());
  }
  return result;
}

/** 解析一段欄位定義：名稱、型別與是否有行內 COMMENT（MariaDB）。 @param input 定義文字與位置。 @returns 欄位資訊。 */
function sqlColumn({ text, index }: { text: string; index: number }): ColumnInfo {
  const match = /^(`[^`]+`|"[^"]+"|\[[^\]]+\]|[A-Za-z_][\w$]*)\s+(\[?[A-Za-z][A-Za-z0-9]*\]?(?:\s*\([^)]*\))?(?:\s+with(?:out)?\s+time\s+zone)?)/i.exec(text);
  return { name: bareName(match?.[1] ?? text.split(/\s+/)[0]), type: match?.[2] ?? null, hasComment: /\bCOMMENT\s+'/i.test(text), index };
}

/** 檢查 SQL 檔。 @param input 收集器、原文與資料庫語法。 */
function checkSql({ collector, source, dialect }: { collector: Collector; source: string; dialect: Exclude<SqlDialect, 'unknown'> }) {
  collector.dialect = dialect;
  const masked = maskSql(source, dialect);
  const comments = separateComments({ masked, source });
  const create = new RegExp(`\\bCREATE\\s+(?:OR\\s+REPLACE\\s+)?(?:TEMPORARY\\s+)?TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?${qualifiedIdentifier}\\s*\\(`, 'gi');
  for (const match of masked.matchAll(create)) {
    const index = match.index ?? 0;
    const open = index + match[0].length - 1;
    const close = closingParen({ text: masked, open });
    if (close < 0) continue;
    const table = bareName(match[1]);
    const options = masked.slice(close + 1, statementEnd({ masked, start: close + 1 }));
    const columns = splitTopLevel({ text: masked.slice(open + 1, close), offset: open + 1 })
      .filter(part => !constraintWords.has(part.text.split(/[\s(]/)[0].toUpperCase()))
      .map(sqlColumn)
      .map(column => ({ ...column, hasComment: column.hasComment || comments.has(`${table}.${column.name}`.toLowerCase()) }));
    checkTable({ collector, table, index, hasComment: /\bCOMMENT\s*=?\s*'/i.test(options) || comments.has(table.toLowerCase()), columns });
  }
  const alter = new RegExp(`\\bALTER\\s+(?:ONLINE\\s+|IGNORE\\s+)*TABLE\\s+(?:IF\\s+EXISTS\\s+)?(?:ONLY\\s+)?${qualifiedIdentifier}\\s+`, 'gi');
  for (const match of masked.matchAll(alter)) {
    const start = (match.index ?? 0) + match[0].length;
    const table = bareName(match[1]);
    for (const part of splitTopLevel({ text: masked.slice(start, statementEnd({ masked, start })), offset: start })) {
      // PostgreSQL 與 SQL Server 的 ALTER COLUMN 只改型別或預設值，原有的註解保留：只檢查時間型別
      const alterColumn = new RegExp(`^ALTER\\s+COLUMN\\s+(${identifierPart})\\s+(?:(?:SET\\s+DATA\\s+)?TYPE\\s+)?`, 'i').exec(part.text);
      if (alterColumn) {
        const rest = part.text.slice(alterColumn[0].length);
        if (/^(?:SET|DROP|ADD|RESET|RENAME)\b/i.test(rest)) continue;
        const column = sqlColumn({ text: `${alterColumn[1]} ${rest}`, index: part.index });
        checkColumn({ collector, table, column: { ...column, hasComment: true } });
        continue;
      }
      const action = /^(?:ADD|MODIFY)\s+(?:COLUMN\s+)?(?:IF\s+NOT\s+EXISTS\s+|IF\s+EXISTS\s+)?|^CHANGE\s+(?:COLUMN\s+)?(?:IF\s+EXISTS\s+)?(?:`[^`]+`|[A-Za-z_][\w$]*)\s+/i.exec(part.text);
      if (!action) continue;
      const rest = part.text.slice(action[0].length);
      const first = rest.split(/[\s(]/)[0].toUpperCase();
      if (!rest || rest.startsWith('(') || constraintWords.has(first)) continue;
      const column = sqlColumn({ text: rest, index: part.index + action[0].length });
      checkColumn({ collector, table, column: { ...column, hasComment: column.hasComment || comments.has(`${table}.${column.name}`.toLowerCase()) } });
    }
  }
}

// ---------- EF Core migration ----------

/**
 * 把 C# 的字串內容換成底線、註解換成空白，保留引號、換行與位置；處理一般字串、逐字字串（@""）與插值字串。
 * @param source C# 原文。
 * @returns 與原文等長的遮罩文字。
 */
function maskCSharp(source: string): string {
  const output = source.split('');
  let index = 0;
  while (index < source.length) {
    const char = source[index];
    const next = source[index + 1];
    if (char === '/' && next === '/') {
      while (index < source.length && source[index] !== '\n') output[index++] = ' ';
      continue;
    }
    if (char === '/' && next === '*') {
      const end = source.indexOf('*/', index + 2);
      const stop = end < 0 ? source.length : end + 2;
      for (; index < stop; index++) if (source[index] !== '\n') output[index] = ' ';
      continue;
    }
    if (char === '"') {
      const verbatim = source[index - 1] === '@' || (source[index - 1] === '$' && source[index - 2] === '@');
      index++;
      while (index < source.length) {
        if (verbatim && source[index] === '"' && source[index + 1] === '"') {
          output[index] = '_';
          output[index + 1] = '_';
          index += 2;
          continue;
        }
        if (source[index] === '"') break;
        if (!verbatim && source[index] === '\\') {
          output[index] = '_';
          index++;
        }
        if (source[index] !== '\n') output[index] = '_';
        index++;
      }
      index++;
      continue;
    }
    index++;
  }
  return output.join('');
}

/** 只保留呼叫參數的最外層：巢狀括號、大括號與中括號內的文字換成空白，讓具名參數只比對到這一層。 @param text 參數文字。 @returns 等長文字。 */
function topLevel(text: string): string {
  let depth = 0;
  return text.split('').map(char => {
    if ('({['.includes(char)) return depth++ === 0 ? char : ' ';
    if (')}]'.includes(char)) return --depth === 0 ? char : ' ';
    return depth === 0 || char === '\n' ? char : ' ';
  }).join('');
}

/** 取出具名參數的字串值（從原文取，遮罩文字只用來定位）。 @param input 遮罩後的最外層參數、原文、參數起點與參數名稱。 @returns 字串值；沒有這個參數時為 null。 */
function namedString({ masked, source, offset, name }: { masked: string; source: string; offset: number; name: string }): string | null {
  const match = new RegExp(`\\b${name}:\\s*"`).exec(masked);
  if (!match) return null;
  const start = offset + match.index + match[0].length;
  const end = source.indexOf('"', start);
  return end < 0 ? null : source.slice(start, end);
}

/** 找出 migrationBuilder 的某個呼叫並回傳參數範圍。 @param input 遮罩文字與方法名稱的正規式。 @returns 每次呼叫的起點與參數（不含外層括號）範圍。 */
function calls({ masked, method }: { masked: string; method: string }): Array<{ index: number; open: number; close: number }> {
  const result: Array<{ index: number; open: number; close: number }> = [];
  for (const match of masked.matchAll(new RegExp(`\\bmigrationBuilder\\s*\\.\\s*(?:${method})\\s*(?:<[^>()]*>)?\\s*\\(`, 'g'))) {
    const open = (match.index ?? 0) + match[0].length - 1;
    const close = closingParen({ text: masked, open });
    if (close > 0) result.push({ index: match.index ?? 0, open, close });
  }
  return result;
}

/** 檢查 EF Core migration。 @param input 收集器與原文。 */
function checkMigration({ collector, source }: { collector: Collector; source: string }) {
  // provider 的 annotation 透露 migration 是哪一種資料庫產生的；都沒有時三種時間型別都接受
  collector.dialect = /"MySql:/.test(source) ? 'mariadb' : /"Npgsql:/.test(source) ? 'postgresql' : /"SqlServer:/.test(source) ? 'sqlserver' : 'unknown';
  const masked = maskCSharp(source);
  for (const call of calls({ masked, method: 'CreateTable' })) {
    const args = masked.slice(call.open + 1, call.close);
    const top = topLevel(args);
    const table = namedString({ masked: top, source, offset: call.open + 1, name: 'name' }) ?? '';
    const columns: ColumnInfo[] = [];
    const columnPattern = /\b(@?[A-Za-z_]\w*)\s*=\s*table\s*\.\s*Column\s*<[^>()]*>\s*\(/g;
    for (const match of args.matchAll(columnPattern)) {
      const open = call.open + 1 + (match.index ?? 0) + match[0].length - 1;
      const close = closingParen({ text: masked, open });
      if (close < 0) continue;
      const columnTop = topLevel(masked.slice(open + 1, close));
      columns.push({
        name: namedString({ masked: columnTop, source, offset: open + 1, name: 'name' }) ?? match[1].replace(/^@/, ''),
        type: namedString({ masked: columnTop, source, offset: open + 1, name: 'type' }),
        hasComment: /\bcomment:\s*"/.test(columnTop),
        index: call.open + 1 + (match.index ?? 0),
      });
    }
    checkTable({ collector, table, index: call.index, hasComment: /\bcomment:\s*"/.test(top), columns });
  }
  for (const call of calls({ masked, method: 'AddColumn|AlterColumn' })) {
    const top = topLevel(masked.slice(call.open + 1, call.close));
    const read = (name: string) => namedString({ masked: top, source, offset: call.open + 1, name });
    checkColumn({ collector, table: read('table') ?? '', column: { name: read('name') ?? '', type: read('type'), hasComment: /\bcomment:\s*"/.test(top), index: call.index } });
  }
  for (const call of calls({ masked, method: 'RenameTable|RenameColumn' })) {
    const top = topLevel(masked.slice(call.open + 1, call.close));
    const newName = namedString({ masked: top, source, offset: call.open + 1, name: 'newName' });
    if (newName !== null && !snakeCase.test(newName)) collector.add({ index: call.index, message: `新名稱 ${newName} 須為 snake_case` });
  }
}

/** 檢查設定範圍內的 SQL 檔與 EF Core migration；其他副檔名略過。 @param input 設定、要檢查的檔案與讀檔函式。 @returns 問題清單。 */
export function checkDdl({ adapter, files, text }: { adapter: DdlAdapter; files: readonly string[]; text: TextOf }): Finding[] {
  const matches = globMatcher(adapter.include);
  const findings: Finding[] = [];
  for (const path of files) {
    const sql = /\.sql$/i.test(path);
    if (!matches(path) || (!sql && !path.endsWith('.cs'))) continue;
    const source = text(path);
    if (source === undefined) continue;
    const collector = new Collector({ path, source });
    if (sql) checkSql({ collector, source, dialect: adapter.dialect ?? detectSqlDialect(source) });
    else checkMigration({ collector, source });
    findings.push(...collector.findings);
  }
  return findings;
}
