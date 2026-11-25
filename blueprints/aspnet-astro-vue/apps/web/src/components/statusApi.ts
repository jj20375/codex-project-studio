/** @file 呼叫後端狀態 API 的封裝；畫面只使用這裡的型別與函式，不直接組網址。 */

/** 資料庫連線狀態與顯示文字，與後端 DatabaseState 列舉一致（JSON 以 camelCase 字串傳遞）。 */
export const databaseStates = { ok: '正常', unavailable: '無法連線' } as const;

/** 後端 /api/status 的回應。 */
export interface StatusResponse {
  /** 服務名稱。 */ service: string;
  /** 資料庫連線狀態代碼。 */ database: keyof typeof databaseStates;
  /** 檢查時間（ISO 8601）。 */ checkedAt: string;
}

/**
 * 取得服務狀態。
 * @param input 取消用的訊號。
 * @returns 服務狀態。
 */
export async function fetchStatusApi({ signal }: { signal?: AbortSignal } = {}): Promise<StatusResponse> {
  const response = await fetch('/api/status', { signal, headers: { accept: 'application/json' } });
  if (!response.ok) throw new Error(`無法取得服務狀態（${response.status}）`);
  return (await response.json()) as StatusResponse;
}
