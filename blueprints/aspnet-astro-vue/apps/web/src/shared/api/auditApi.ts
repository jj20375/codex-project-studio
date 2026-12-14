/** @file 稽核紀錄 API 的封裝；只能查詢。 */
import { toQueryString, type ListQuery, type PagedResult } from '@/shared/table/dataTable';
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
 * 依列表條件查詢稽核紀錄，預設由新到舊；關鍵字比對動作代號、操作者與摘要，可排序 created_at、action。
 * @param input 列表條件與取消用的訊號。
 * @returns 這一頁的紀錄與總筆數。
 */
export function listAuditLogsApi({ query, signal }: { query: ListQuery; signal?: AbortSignal }): Promise<PagedResult<AuditLog>> {
  return requestJson<PagedResult<AuditLog>>({ url: `/api/audit-logs${toQueryString(query)}`, signal, fallback: '無法取得稽核紀錄' });
}
