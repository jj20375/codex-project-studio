/** @file 後台管理最新消息的 API（公開網站能力）：列表、新增、修改、刪除；需要登入與最新消息的權限。 */
import { toQueryString, type ListQuery, type PagedResult } from '@/shared/table/dataTable';
import { requestJson } from './apiClient';

/** 後台的一則消息，對應後端 NewsPostResponse。 */
export interface NewsPost {
  /** 識別碼。 */ id: number;
  /** 公開識別碼。 */ publicId: string;
  /** 標題。 */ title: string;
  /** 摘要。 */ summary: string | null;
  /** 內文（純文字）。 */ body: string;
  /** 是否發布。 */ isPublished: boolean;
  /** 發布時間（ISO 8601）；未發布為 null。 */ publishedAt: string | null;
  /** 最後更新時間（ISO 8601）。 */ updatedAt: string;
}

/** 新增或修改消息的內容，對應後端 SaveNewsPostRequest。 */
export interface NewsPostInput {
  /** 標題（1～200 字）。 */ title: string;
  /** 摘要（最多 500 字）。 */ summary: string | null;
  /** 內文（純文字，1～20000 字）。 */ body: string;
  /** 是否發布。 */ isPublished: boolean;
  /** 發布時間（ISO 8601）；發布但未填時以現在為準，未來時間代表排程。 */ publishedAt: string | null;
}

/**
 * 依列表條件查詢消息；關鍵字比對標題。
 * @param query 列表條件。
 * @returns 這一頁的消息與總筆數。
 */
export function listNewsPostsApi(query: ListQuery): Promise<PagedResult<NewsPost>> {
  return requestJson<PagedResult<NewsPost>>({ url: `/api/news-posts${toQueryString(query)}`, fallback: '無法取得最新消息' });
}

/**
 * 新增消息。
 * @param input 內容。
 * @returns 新增的消息。
 */
export function createNewsPostApi(input: NewsPostInput): Promise<NewsPost> {
  return requestJson<NewsPost>({ url: '/api/news-posts', method: 'POST', body: input, fallback: '新增失敗' });
}

/**
 * 修改消息。
 * @param input 識別碼與內容。
 * @returns 修改後的消息。
 */
export function updateNewsPostApi({ id, input }: { id: number; input: NewsPostInput }): Promise<NewsPost> {
  return requestJson<NewsPost>({ url: `/api/news-posts/${id}`, method: 'PUT', body: input, fallback: '修改失敗' });
}

/**
 * 刪除消息（之後公開網站也看不到）。
 * @param id 識別碼。
 */
export function deleteNewsPostApi(id: number): Promise<void> {
  return requestJson<void>({ url: `/api/news-posts/${id}`, method: 'DELETE', fallback: '刪除失敗' });
}
