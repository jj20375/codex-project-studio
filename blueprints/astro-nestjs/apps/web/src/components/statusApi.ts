/** @file 將前端的服務狀態查詢集中在同源 API 封裝。 */

/** 取得 API 是否回報可用；異常回應交由畫面顯示。 */
export async function fetchStatus() {
  const response = await fetch('/api/status');
  if (!response.ok) throw new Error('服務暫時無法使用');
  const body: unknown = await response.json();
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
