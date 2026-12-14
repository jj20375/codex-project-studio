/** @file 全站共用的資料表格：TanStack Table 管理排序與分頁的狀態，外觀集中在這裡。搜尋、排序與分頁一律由後端處理：表格只顯示後端回傳的這一頁，點表頭或換頁時呼叫 onChange，由頁面帶著新條件重新呼叫 API。頁面不可自己寫表格。 */
import type { CSSProperties, ReactNode } from 'react';
import { flexRender, useTable, type Updater } from '@tanstack/react-table';
import {
  dataTableFeatures,
  pageSizeOptions,
  toSorting,
  type DataColumn,
  type DataColumnMeta,
  type DataTableFeatures,
  type ListQuery,
  type SortingState,
} from '@/shared/table/dataTable';

/** 表格的輸入。 */
export interface DataTableProps<T extends object> {
  /** 這一頁的資料（後端回傳的 items）。 */
  data: readonly T[];
  /** 欄位定義，以 shared/table/dataTable.ts 的 dataColumns<T>() 建立。 */
  columns: DataColumn<T>[];
  /** 符合條件的總筆數（後端回傳的 total），用來算頁數。 */
  total: number;
  /** 目前的查詢條件；頁碼、每頁筆數與排序以它為準。 */
  query: ListQuery;
  /** 排序或換頁時收到新的查詢條件（關鍵字不變）；頁面據此重新呼叫 API。 */
  onChange: (query: ListQuery) => void;
  /** 每列的唯一鍵欄位，預設 id。 */
  rowKey?: keyof T & string;
  /** 載入中；顯示提示並停用換頁。 */
  loading?: boolean;
  /** 沒有資料時顯示的內容。 */
  empty?: ReactNode;
}

/** 表格外觀集中定義，頁面不另外設定樣式。 */
const styles = {
  table: { width: '100%', borderCollapse: 'collapse', textAlign: 'left' },
  cell: { borderBottom: '1px solid #d0d7de', padding: 8, verticalAlign: 'top' },
  head: { background: '#f6f8fa', whiteSpace: 'nowrap' },
  sort: { border: 0, background: 'none', padding: 0, font: 'inherit', cursor: 'pointer' },
  empty: { color: '#57606a', textAlign: 'center' },
  pager: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: 12,
    alignItems: 'center',
    justifyContent: 'flex-end',
    marginTop: 8,
  },
} satisfies Record<string, CSSProperties>;

/**
 * 依 updater 算出新狀態（TanStack 的狀態更新可能是值或函式）。
 * @param input 更新方式與目前狀態。
 * @returns 新狀態。
 */
function resolve<V>({ updater, current }: { updater: Updater<V>; current: V }): V {
  return typeof updater === 'function' ? (updater as (old: V) => V)(current) : updater;
}

/**
 * 欄位的寬度與對齊。
 * @param meta 欄位定義的 meta。
 * @returns 儲存格樣式。
 */
function columnStyle(meta: DataColumnMeta | undefined): CSSProperties {
  return { ...styles.cell, width: meta?.width, textAlign: meta?.align };
}

/** 以一致的外觀顯示後端分頁的資料，並提供排序與換頁。 */
export default function DataTable<T extends object>({
  data,
  columns,
  total,
  query,
  onChange,
  rowKey = 'id' as keyof T & string,
  loading = false,
  empty = '沒有資料',
}: DataTableProps<T>) {
  const sorting = toSorting(query);
  const table = useTable<DataTableFeatures, T>({
    features: dataTableFeatures,
    columns,
    data: data as T[],
    getRowId: (row: T) => String((row as Record<string, unknown>)[rowKey]),
    defaultColumn: { enableSorting: false },
    // 排序與分頁由後端處理：表格只記錄狀態並通知頁面，不自己重排或切資料
    manualSorting: true,
    manualPagination: true,
    rowCount: total,
    // 只在升冪與降冪之間切換；取消排序會讓預設排序的欄位點了沒反應
    enableSortingRemoval: false,
    sortDescFirst: false,
    autoResetPageIndex: false,
    state: { sorting, pagination: { pageIndex: query.page - 1, pageSize: query.pageSize } },
    // 換排序回到第一頁，避免停在新排序下不存在的頁碼
    onSortingChange: (updater: Updater<SortingState>) => {
      const next = resolve({ updater, current: sorting })[0];
      onChange({ ...query, page: 1, sort: next?.id ?? null, desc: next?.desc ?? false });
    },
  });
  const rows = table.getRowModel().rows;
  const pageCount = Math.max(1, Math.ceil(total / query.pageSize));

  /**
   * 換頁或改每頁筆數；改每頁筆數時回到第一頁，換頁時限制在現有頁數內。
   * @param input 新的頁碼與每頁筆數。
   */
  const changePage = ({ page, pageSize = query.pageSize }: { page: number; pageSize?: number }) => {
    const target = pageSize === query.pageSize ? Math.min(Math.max(1, page), pageCount) : 1;
    onChange({ ...query, page: target, pageSize });
  };

  return (
    <div aria-busy={loading}>
      <div style={{ overflowX: 'auto' }}>
        <table style={styles.table}>
          <thead>
            {table.getHeaderGroups().map((group) => (
              <tr key={group.id}>
                {group.headers.map((header) => {
                  const order = header.column.getIsSorted();
                  const style = { ...columnStyle(header.column.columnDef.meta), ...styles.head };
                  if (!header.column.getCanSort())
                    return (
                      <th key={header.id} style={style}>
                        {header.isPlaceholder
                          ? null
                          : flexRender(header.column.columnDef.header, header.getContext())}
                      </th>
                    );
                  return (
                    <th
                      key={header.id}
                      style={style}
                      aria-sort={
                        order === 'asc' ? 'ascending' : order === 'desc' ? 'descending' : 'none'
                      }
                    >
                      <button
                        type="button"
                        style={styles.sort}
                        onClick={header.column.getToggleSortingHandler()}
                      >
                        {flexRender(header.column.columnDef.header, header.getContext())}{' '}
                        <span aria-hidden="true">
                          {order === 'asc' ? '▲' : order === 'desc' ? '▼' : '↕'}
                        </span>
                      </button>
                    </th>
                  );
                })}
              </tr>
            ))}
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                {row.getAllCells().map((cell) => (
                  <td key={cell.id} style={columnStyle(cell.column.columnDef.meta)}>
                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                  </td>
                ))}
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td
                  colSpan={table.getAllLeafColumns().length}
                  style={{ ...styles.cell, ...styles.empty }}
                >
                  {loading ? '載入中…' : empty}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <nav style={styles.pager} aria-label="分頁">
        <span>共 {total} 筆</span>
        <button
          type="button"
          disabled={loading || query.page <= 1}
          onClick={() => changePage({ page: query.page - 1 })}
        >
          上一頁
        </button>
        <span>
          第 {query.page} / {pageCount} 頁
        </span>
        <button
          type="button"
          disabled={loading || query.page >= pageCount}
          onClick={() => changePage({ page: query.page + 1 })}
        >
          下一頁
        </button>
        <label>
          每頁{' '}
          <select
            value={query.pageSize}
            disabled={loading}
            onChange={(event) => changePage({ page: 1, pageSize: Number(event.target.value) })}
          >
            {pageSizeOptions.map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </select>{' '}
          筆
        </label>
      </nav>
    </div>
  );
}
