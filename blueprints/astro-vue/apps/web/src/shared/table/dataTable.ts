/** @file 共用表格（app/components/DataTable.vue）的 TanStack Table 設定、欄位型別與列表查詢參數。表格只管理排序與分頁的狀態；搜尋、排序與分頁一律由後端 API 處理，這裡不註冊前端的排序或篩選 row model。 */
import {
  createColumnHelper,
  metaHelper,
  rowPaginationFeature,
  rowSortingFeature,
  tableFeatures,
  type ColumnDef,
  type RowData,
  type SortingState,
} from '@tanstack/vue-table';

/** 欄位的版面設定；不影響資料，只決定這一欄怎麼呈現。 */
export interface DataColumnMeta {
  /** 欄寬（px）；沒指定的欄位平分剩下的寬度。 */ width?: number;
  /** 對齊方式，金額與數量用 right。 */ align?: 'left' | 'center' | 'right';
}

/** 表格啟用的功能：排序與分頁狀態（實際排序與分頁由後端處理），以及欄位的版面設定。 */
export const dataTableFeatures = tableFeatures({
  rowSortingFeature,
  rowPaginationFeature,
  columnMeta: metaHelper<DataColumnMeta>(),
});

/** 表格功能的型別，DataTable 與欄位定義共用。 */
export type DataTableFeatures = typeof dataTableFeatures;

/** 一個欄位的定義；欄位 id 即排序時送給後端的 sort 代號（snake_case）。欄位值型別依欄位而異，第三個型別參數沿用 TanStack 的寫法放寬，否則不同型別的欄位無法放在同一個陣列。 */
export type DataColumn<T extends RowData> = ColumnDef<DataTableFeatures, T, any>;

/**
 * 建立某種資料列的欄位定義工具。沒有 enableSorting: true 的欄位不能點表頭排序；自訂儲存格內容放在 DataTable 的 #cell slot。
 * 例：dataColumns<UserSummary>().accessor('email', { id: 'email', header: '電子郵件', enableSorting: true })。
 * @returns TanStack 的欄位工具。
 */
export function dataColumns<T extends RowData>() {
  return createColumnHelper<DataTableFeatures, T>();
}

/** 列表查詢條件，對應後端的 ListQuery。 */
export interface ListQuery {
  /** 關鍵字；空字串視為不搜尋。 */ keyword?: string;
  /** 第幾頁，從 1 開始。 */ page: number;
  /** 每頁筆數，預設 20、上限 200。 */ pageSize: number;
  /** 排序欄位代號；null 時用後端的預設排序。 */ sort: string | null;
  /** 是否由大到小。 */ desc: boolean;
}

/** 列表查詢的回傳格式，對應後端的 PagedResult。 */
export interface PagedResult<T> {
  /** 符合條件的總筆數。 */ total: number;
  /** 目前頁碼。 */ page: number;
  /** 每頁筆數。 */ pageSize: number;
  /** 這一頁的資料。 */ items: T[];
}

/** 每頁筆數的預設值，與後端一致。 */
export const defaultPageSize = 20;

/** 每頁筆數的選項；上限與後端的 200 筆一致。 */
export const pageSizeOptions = [20, 50, 100, 200] as const;

/**
 * 建立第一頁、預設排序的查詢條件。
 * @param input 預設排序；省略時由後端決定。
 * @returns 查詢條件。
 */
export function initialListQuery({ sort = null, desc = false }: { sort?: string | null; desc?: boolean } = {}): ListQuery {
  return { keyword: '', page: 1, pageSize: defaultPageSize, sort, desc };
}

/**
 * 查詢條件轉成網址查詢字串（含開頭的 ?）；空的關鍵字與排序不送出。
 * @param query 查詢條件。
 * @returns 查詢字串。
 */
export function toQueryString(query: ListQuery): string {
  const params = new URLSearchParams({ page: String(query.page), pageSize: String(query.pageSize) });
  const keyword = query.keyword?.trim();
  if (keyword) params.set('keyword', keyword);
  if (query.sort) {
    params.set('sort', query.sort);
    params.set('desc', String(query.desc));
  }
  return `?${params.toString()}`;
}

/**
 * 查詢條件的排序轉成表格的排序狀態；沒有排序時表頭不顯示已排序。
 * @param query 查詢條件。
 * @returns 表格的排序狀態。
 */
export function toSorting(query: ListQuery): SortingState {
  return query.sort ? [{ id: query.sort, desc: query.desc }] : [];
}

export type { SortingState };
