/** @file 將前端的服務狀態查詢集中在同源 API 封裝。 */
import { getJson } from './apiClient';

/** 取得 API 是否回報可用；異常回應以 ApiError 交由畫面顯示。 */
export async function fetchStatus(): Promise<boolean> {
  const body = await getJson({ url: '/api/status', fallback: '服務暫時無法使用' });
  if (
    !body ||
    typeof body !== 'object' ||
    !('available' in body) ||
    typeof body.available !== 'boolean'
  ) {
    throw new Error('服務回應格式錯誤');
  }
  return body.available;
}
