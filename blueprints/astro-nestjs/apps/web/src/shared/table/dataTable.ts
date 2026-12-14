/** @file 共用表格（app/components/DataTable.tsx）的 TanStack Table 設定、欄位型別與列表查詢參數。表格只管理排序與分頁的狀態；搜尋、排序與分頁一律由後端 API 處理，這裡不註冊前端的排序或篩選 row model。 */
import {
  createColumnHelper,
  metaHelper,
  rowPaginationFeature,
  rowSortingFeature,
  tableFeatures,
  type ColumnDef,
  type RowData,
  type SortingState,
} from '@tanstack/react-table';

/** 欄位的顯示設定，放在欄位定義的 meta。 */
export interface DataColumnMeta {
  /** 欄寬（px）；不填由瀏覽器依內容決定。 */
  width?: number;
  /** 對齊方式；數字欄位通常靠右。 */
  align?: 'left' | 'center' | 'right';
}

/** 表格啟用的功能：排序與分頁（都交給後端處理）。 */
export const dataTableFeatures = tableFeatures({
  rowSortingFeature,
  rowPaginationFeature,
  columnMeta: metaHelper<DataColumnMeta>(),
});

/** 表格功能的型別，供欄位與元件共用。 */
export type DataTableFeatures = typeof dataTableFeatures;

/** 一個欄位的定義；欄位 id 即排序時送給後端的 sort 代號（snake_case）。欄位值型別依欄位而異，第三個型別參數沿用 TanStack 的寫法放寬，否則不同型別的欄位無法放在同一個陣列。 */
export type DataColumn<T extends RowData> = ColumnDef<DataTableFeatures, T, any>;

/**
 * 建立某種資料列的欄位定義工具。沒有 enableSorting: true 的欄位不能點表頭排序；自訂儲存格內容寫在欄位的 cell。
 * 例：dataColumns<UserSummary>().accessor('email', { id: 'email', header: '電子郵件', enableSorting: true })。
 * @returns TanStack 的欄位工具；accessor 定義資料欄位，display 定義操作欄等不對應資料的欄位。
 */
export function dataColumns<T extends RowData>() {
  return createColumnHelper<DataTableFeatures, T>();
}

/** 列表查詢條件，與後端的 ListQuery 一致。 */
export interface ListQuery {
  /** 搜尋關鍵字；空白代表不篩選。 */
  keyword?: string;
  /** 頁碼，從 1 起算。 */
  page: number;
  /** 每頁筆數，預設 20、上限 200。 */
  pageSize: number;
  /** 排序欄位代號（snake_case）；null 代表後端的預設排序。 */
  sort: string | null;
  /** 是否遞減排序。 */
  desc: boolean;
}

/** 分頁查詢的結果，與後端的 PagedResult 一致。 */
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

/** 每頁筆數的預設值，與後端一致。 */
export const defaultPageSize = 20;

/** 每頁筆數的選項；最大值即後端的上限。 */
export const pageSizeOptions = [20, 50, 100, 200] as const;

/**
 * 建立預設的查詢條件。
 * @param input 預設排序欄位與方向；不填則用後端的預設排序。
 * @returns 第一頁、每頁 20 筆的條件。
 */
export function initialListQuery({
  sort = null,
  desc = false,
}: { sort?: string | null; desc?: boolean } = {}): ListQuery {
  return { keyword: '', page: 1, pageSize: defaultPageSize, sort, desc };
}

/**
 * 把查詢條件轉成網址參數。
 * @param query 查詢條件。
 * @returns 以 ? 開頭的參數字串；空白關鍵字與預設排序不送出。
 */
export function toQueryString(query: ListQuery): string {
  const params = new URLSearchParams({
    page: String(query.page),
    pageSize: String(query.pageSize),
  });
  const keyword = query.keyword?.trim();
  if (keyword) params.set('keyword', keyword);
  if (query.sort) {
    params.set('sort', query.sort);
    params.set('desc', String(query.desc));
  }
  return `?${params.toString()}`;
}

/**
 * 查詢條件的排序轉成表格的排序狀態。
 * @param query 查詢條件。
 * @returns 有排序時為單一欄位的排序狀態，否則為空陣列。
 */
export function toSorting(query: ListQuery): SortingState {
  return query.sort ? [{ id: query.sort, desc: query.desc }] : [];
}

export type { SortingState };
