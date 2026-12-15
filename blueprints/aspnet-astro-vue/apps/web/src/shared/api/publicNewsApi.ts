/** @file 公開網站讀取最新消息的 API（公開網站能力）：只呼叫 /api/public/ 底下允許匿名的端點，不帶登入 token、不換發登入，訪客瀏覽時不會觸發登入流程。 */
import { apiUrl } from './apiBase';
import { readApiError } from './apiClient';

/** 公開的一則消息，對應後端 PublicNewsResponse。 */
export interface PublicNewsItem {
  /** 公開識別碼（uuid），用於網址。 */ id: string;
  /** 標題。 */ title: string;
  /** 摘要；沒有時為 null。 */ summary: string | null;
  /** 內文（純文字）；列表中為 null。 */ body: string | null;
  /** 發布時間（ISO 8601）。 */ publishedAt: string;
}

/** 公開消息列表。 */
export interface PublicNewsPage {
  /** 總筆數。 */ total: number;
  /** 頁碼。 */ page: number;
  /** 每頁筆數。 */ pageSize: number;
  /** 這一頁的消息（新的在前）。 */ items: PublicNewsItem[];
}

/**
 * 以匿名方式讀取公開端點。
 * @param input 路徑與失敗時的預設訊息。
 * @returns 解析後的內容。
 */
async function getPublic<T>({ url, fallback }: { url: string; fallback: string }): Promise<T> {
  const response = await fetch(apiUrl(url), { headers: { accept: 'application/json' }, credentials: 'omit' });
  if (!response.ok) throw await readApiError({ response, fallback });
  return (await response.json()) as T;
}

/**
 * 列出已發布的消息。
 * @param input 頁碼與每頁筆數。
 * @returns 這一頁的消息。
 */
export function listPublicNewsApi({ page = 1, pageSize = 10 }: { page?: number; pageSize?: number } = {}): Promise<PublicNewsPage> {
  return getPublic<PublicNewsPage>({ url: `/api/public/news?page=${page}&pageSize=${pageSize}`, fallback: '無法取得最新消息' });
}

/**
 * 讀取一則已發布的消息。
 * @param id 公開識別碼。
 * @returns 消息內容。
 */
export function getPublicNewsApi(id: string): Promise<PublicNewsItem> {
  return getPublic<PublicNewsItem>({ url: `/api/public/news/${encodeURIComponent(id)}`, fallback: '找不到這則消息' });
}
