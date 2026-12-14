/** @file 列表查詢的統一條件與回傳格式：keyword、page、pageSize（預設 20、上限 200）、sort、desc，回傳 { total, page, pageSize, items }。Controller 以 parseListQuery 驗證網址參數，不合法時回 400 request.invalid。 */
import { ApiProblem } from './api-problem';

/** 每頁筆數的預設值。 */
export const defaultPageSize = 20;
/** 每頁筆數的上限，避免一次查詢過多資料。 */
export const maxPageSize = 200;

/** 驗證後的列表查詢條件。 */
export interface ListQuery {
  /** 去除前後空白的關鍵字；沒有關鍵字時為 null。 */
  keyword: string | null;
  /** 頁碼，從 1 起算。 */
  page: number;
  /** 每頁筆數。 */
  pageSize: number;
  /** 排序欄位代號（snake_case）；null 代表預設排序。 */
  sort: string | null;
  /** 是否遞減排序。 */
  desc: boolean;
}

/** 分頁查詢的結果。 */
export interface PagedResult<T> {
  /** 符合條件的總筆數。 */
  total: number;
  /** 目前頁碼。 */
  page: number;
  /** 每頁筆數。 */
  pageSize: number;
  /** 這一頁的資料。 */
  items: T[];
}

/**
 * 參數不合法時拋出 400。
 * @param title 給使用者看的說明。
 */
function invalid(title: string): never {
  throw new ApiProblem({ status: 400, errorCode: 'request.invalid', title });
}

/**
 * 讀取正整數參數。
 * @param input 參數值、預設值、上限與參數說明。
 * @returns 整數值。
 */
function integer({
  value,
  fallback,
  max,
  label,
}: {
  value: unknown;
  fallback: number;
  max: number;
  label: string;
}): number {
  if (value === undefined || value === '') return fallback;
  const number = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : Number.NaN;
  if (!Number.isSafeInteger(number) || number < 1 || number > max)
    invalid(`${label}須為 1 到 ${max} 的整數`);
  return number;
}

/**
 * 驗證網址參數並轉成列表條件。
 * @param input 網址參數（@Query() 取得的物件）與這個列表允許的排序欄位代號。
 * @returns 列表條件。
 */
export function parseListQuery({
  raw,
  sortable,
}: {
  raw: Record<string, unknown>;
  sortable: readonly string[];
}): ListQuery {
  const keyword = raw.keyword === undefined ? '' : raw.keyword;
  if (typeof keyword !== 'string' || keyword.length > 100) invalid('關鍵字須為 100 字以內的文字');
  const sort = raw.sort === undefined || raw.sort === '' ? null : raw.sort;
  if (sort !== null && (typeof sort !== 'string' || !sortable.includes(sort)))
    invalid('不支援這個排序欄位');
  if (raw.desc !== undefined && raw.desc !== 'true' && raw.desc !== 'false')
    invalid('排序方向須為 true 或 false');
  return {
    keyword: keyword.trim() || null,
    page: integer({ value: raw.page, fallback: 1, max: 1_000_000, label: '頁碼' }),
    pageSize: integer({
      value: raw.pageSize,
      fallback: defaultPageSize,
      max: maxPageSize,
      label: '每頁筆數',
    }),
    sort,
    desc: raw.desc === 'true',
  };
}
