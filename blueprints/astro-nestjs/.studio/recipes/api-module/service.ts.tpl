/** @file 定義 {{name.kebab}} 的業務服務；搜尋、排序與分頁在資料來源處理，接上資料庫後改成查詢條件，不在前端過濾。 */
import { Injectable } from '@nestjs/common';
import type { ListQuery, PagedResult } from '../../common/list-query';

/** {{name.kebab}} 的回應契約。 */
export interface {{name.pascal}}Item {
  /** 識別碼。 */
  id: number;
  /** 名稱。 */
  name: string;
}

/** 讓 HTTP 層透過同一入口取得 {{name.kebab}} 資料。 */
@Injectable()
export class {{name.pascal}}Service {
  /** 範例資料；接上資料庫後改由 repository 提供。 */
  private readonly items: {{name.pascal}}Item[] = [];

  /** 依列表條件回傳這一頁的資料與總筆數。 */
  list(query: ListQuery): PagedResult<{{name.pascal}}Item> {
    const matched = this.items.filter(
      (item) => !query.keyword || item.name.includes(query.keyword),
    );
    const sorted = [...matched].sort((a, b) => {
      const order = query.sort === 'name' ? a.name.localeCompare(b.name) : a.id - b.id;
      return query.desc ? -order : order;
    });
    const start = (query.page - 1) * query.pageSize;
    return {
      total: sorted.length,
      page: query.page,
      pageSize: query.pageSize,
      items: sorted.slice(start, start + query.pageSize),
    };
  }

  /** 以識別碼找一筆資料；找不到時為 undefined。 */
  find(id: number): {{name.pascal}}Item | undefined {
    return this.items.find((item) => item.id === id);
  }
}
