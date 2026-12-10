/** @file 稽核紀錄 API 的封裝；只能查詢。 */
import { requestJson } from './apiClient';

/** 一筆稽核紀錄，對應後端 AuditLogResponse。 */
export interface AuditLog {
  /** 識別碼。 */ id: number;
  /** 操作者顯示名稱。 */ actorName: string;
  /** 動作代號。 */ action: string;
  /** 目標資源類型。 */ targetType: string;
  /** 目標資源識別碼。 */ targetId: string | null;
  /** 異動摘要。 */ summary: string;
  /** 變更前內容（JSON）。 */ beforeJson: string | null;
  /** 變更後內容（JSON）。 */ afterJson: string | null;
  /** 發生時間（ISO 8601）。 */ createdAt: string;
}

/**
 * 由新到舊列出稽核紀錄。
 * @param input 往前翻頁的起點（上一頁最後一筆的識別碼）與取消用的訊號。
 * @returns 紀錄清單。
 */
export function listAuditLogsApi({ beforeId, signal }: { beforeId?: number; signal?: AbortSignal } = {}): Promise<AuditLog[]> {
  const query = beforeId === undefined ? '' : `?beforeId=${beforeId}`;
  return requestJson<AuditLog[]>({ url: `/api/audit-logs${query}`, signal, fallback: '無法取得稽核紀錄' });
}
