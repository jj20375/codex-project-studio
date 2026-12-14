<!-- @file 全站共用的資料表格：TanStack Table 管理排序與分頁的狀態，外觀集中在這裡。搜尋、排序與分頁一律由後端處理：表格只顯示後端回傳的這一頁，點表頭或換頁時送出 change，由頁面帶著新條件重新呼叫 API。頁面不可自己寫表格。 -->
<script setup lang="ts" generic="T extends object">
// 用法：
// <DataTable :data="result.items" :columns="columns" :total="result.total" :query="query" :loading="loading" @change="onChange">
//   <template #cell="{ columnId, record }">依欄位 id 自訂內容（例如操作按鈕）</template>
//   <template #empty>沒有資料時的畫面</template>
// </DataTable>
// 欄位用 shared/table/dataTable.ts 的 dataColumns<T>() 建立；enableSorting: true 的欄位可點表頭排序，欄位 id 即送給後端的 sort 代號。
import { computed, Comment, defineComponent, Fragment, h, Text, type PropType, type VNode } from 'vue';
import { FlexRender, useTable, type Cell, type Updater } from '@tanstack/vue-table';
import { dataTableFeatures, pageSizeOptions, toSorting, type DataColumn, type DataTableFeatures, type ListQuery, type SortingState } from '@/shared/table/dataTable';

const props = withDefaults(defineProps<{
  /** 這一頁的資料（後端回傳的 items）。 */ data: readonly T[];
  /** 欄位定義。 */ columns: DataColumn<T>[];
  /** 符合條件的總筆數（後端回傳的 total），用來算頁數。 */ total: number;
  /** 目前的查詢條件；頁碼、每頁筆數與排序以它為準。 */ query: ListQuery;
  /** 每列的唯一鍵欄位，預設 id。 */ rowKey?: keyof T & string;
  /** 載入中；顯示提示並停用換頁。 */ loading?: boolean;
  /** 沒有資料時的文字。 */ emptyText?: string;
}>(), { rowKey: 'id' as never, loading: false, emptyText: '沒有資料' });

const emit = defineEmits<{
  /** 排序或換頁時送出新的查詢條件（關鍵字不變）；頁面據此重新呼叫 API。 */ change: [query: ListQuery];
}>();

const slots = defineSlots<{
  /** 自訂儲存格；沒有輸出內容時顯示欄位值。columnId 是欄位 id。 */
  cell?(props: { columnId: string; record: T; value: unknown }): VNode[];
  /** 沒有資料時的畫面。 */
  empty?(): VNode[];
}>();

/** 依 updater 算出新狀態（TanStack 的狀態更新可能是值或函式）。 */
const resolve = <V,>(updater: Updater<V>, current: V): V => (typeof updater === 'function' ? (updater as (old: V) => V)(current) : updater);

/** 目前的排序狀態，由查詢條件決定。 */
const sorting = computed<SortingState>(() => toSorting(props.query));

const table = useTable<DataTableFeatures, T>({
  features: dataTableFeatures,
  columns: computed(() => props.columns),
  // 展開成新陣列：呼叫端原地修改陣列時，TanStack 才會偵測到資料變了
  data: computed(() => [...props.data]),
  getRowId: (row: T) => String((row as Record<string, unknown>)[props.rowKey ?? 'id']),
  defaultColumn: { enableSorting: false },
  // 排序與分頁由後端處理：表格只記錄狀態並通知頁面，不自己重排或切資料
  manualSorting: true,
  manualPagination: true,
  rowCount: computed(() => props.total),
  // 只在升冪與降冪之間切換；取消排序會讓預設排序的欄位點了沒反應
  enableSortingRemoval: false,
  sortDescFirst: false,
  autoResetPageIndex: false,
  state: computed(() => ({
    sorting: sorting.value,
    pagination: { pageIndex: props.query.page - 1, pageSize: props.query.pageSize },
  })),
  // 換排序回到第一頁，避免停在新排序下不存在的頁碼
  onSortingChange: (updater: Updater<SortingState>) => {
    const next = resolve(updater, sorting.value)[0];
    emit('change', { ...props.query, page: 1, sort: next?.id ?? null, desc: next?.desc ?? false });
  },
});

/** 這一頁要顯示的列。 */
const rows = computed(() => table.getRowModel().rows);
/** 總頁數，至少 1 頁。 */
const pageCount = computed(() => Math.max(1, Math.ceil(props.total / props.query.pageSize)));

/**
 * 換頁或改每頁筆數。
 * @param input 新的頁碼與每頁筆數。
 */
function changePage({ page, pageSize = props.query.pageSize }: { page: number; pageSize?: number }) {
  // 改每頁筆數時回到第一頁；換頁時限制在現有頁數內
  const target = pageSize === props.query.pageSize ? Math.min(Math.max(1, page), pageCount.value) : 1;
  emit('change', { ...props.query, page: target, pageSize });
}

/** slot 有輸出實際內容（不是只有註解或空白）。 */
function hasContent(nodes: VNode[] | undefined): boolean {
  return !!nodes?.some(node => {
    if (node.type === Comment) return false;
    if (node.type === Text) return String(node.children ?? '').trim().length > 0;
    if (node.type === Fragment) return hasContent(node.children as VNode[]);
    return true;
  });
}

/** 儲存格：先交給 #cell slot，沒有輸出內容時顯示欄位定義的格式化結果。 */
const CellView = defineComponent({
  props: { cell: { type: Object as PropType<Cell<DataTableFeatures, T, unknown>>, required: true } },
  setup(cellProps) {
    return () => {
      const cell = cellProps.cell;
      const custom = slots.cell?.({ columnId: cell.column.id, record: cell.row.original as T, value: cell.getValue() });
      return hasContent(custom) ? custom : h(FlexRender, { cell });
    };
  },
});

/** 欄位的寬度與對齊。 */
function cellStyle(column: { columnDef: { meta?: unknown } }) {
  const { width, align } = (column.columnDef.meta ?? {}) as { width?: number; align?: 'left' | 'center' | 'right' };
  return { width: width ? `${width}px` : undefined, textAlign: align };
}

/** 表頭的 aria-sort 值，讓輔助工具讀出排序方向。 */
function ariaSort(order: false | 'asc' | 'desc') {
  return order === 'asc' ? 'ascending' : order === 'desc' ? 'descending' : 'none';
}
</script>

<template>
  <div class="data-table" :aria-busy="loading">
    <div class="data-table__scroll">
      <table class="data-table__table">
        <thead>
          <tr v-for="group in table.getHeaderGroups()" :key="group.id">
            <th
              v-for="header in group.headers"
              :key="header.id"
              :style="cellStyle(header.column)"
              :aria-sort="header.column.getCanSort() ? ariaSort(header.column.getIsSorted()) : undefined"
            >
              <button v-if="header.column.getCanSort()" type="button" class="data-table__sort" @click="header.column.getToggleSortingHandler()?.($event)">
                <FlexRender :header="header" />
                <span class="data-table__sort-icon" aria-hidden="true">{{ header.column.getIsSorted() === 'asc' ? '▲' : header.column.getIsSorted() === 'desc' ? '▼' : '↕' }}</span>
              </button>
              <FlexRender v-else-if="!header.isPlaceholder" :header="header" />
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in rows" :key="row.id">
            <td v-for="cell in row.getAllCells()" :key="cell.id" :style="cellStyle(cell.column)">
              <CellView :cell="cell" />
            </td>
          </tr>
          <tr v-if="!rows.length">
            <td :colspan="table.getAllLeafColumns().length" class="data-table__empty">
              <span v-if="loading">載入中…</span>
              <slot v-else name="empty">{{ emptyText }}</slot>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <nav class="data-table__pager" aria-label="分頁">
      <span>共 {{ total }} 筆</span>
      <button type="button" :disabled="loading || query.page <= 1" @click="changePage({ page: query.page - 1 })">上一頁</button>
      <span>第 {{ query.page }} / {{ pageCount }} 頁</span>
      <button type="button" :disabled="loading || query.page >= pageCount" @click="changePage({ page: query.page + 1 })">下一頁</button>
      <label>
        每頁
        <select :value="query.pageSize" :disabled="loading" @change="changePage({ page: 1, pageSize: Number(($event.target as HTMLSelectElement).value) })">
          <option v-for="size in pageSizeOptions" :key="size" :value="size">{{ size }}</option>
        </select>
        筆
      </label>
    </nav>
  </div>
</template>

<style scoped>
.data-table {
  display: grid;
  gap: 8px;
}

.data-table__scroll {
  overflow-x: auto;
}

.data-table__table {
  width: 100%;
  border-collapse: collapse;
  text-align: left;
}

.data-table__table th,
.data-table__table td {
  border-bottom: 1px solid #d0d7de;
  padding: 8px;
  vertical-align: top;
}

.data-table__table th {
  background: #f6f8fa;
  white-space: nowrap;
}

.data-table__sort {
  display: inline-flex;
  gap: 4px;
  align-items: center;
  border: 0;
  background: none;
  padding: 0;
  font: inherit;
  cursor: pointer;
}

.data-table__sort-icon {
  color: #57606a;
  font-size: 0.75em;
}

.data-table__empty {
  color: #57606a;
  text-align: center;
}

.data-table__pager {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: center;
  justify-content: flex-end;
}
</style>
