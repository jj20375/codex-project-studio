/** @file 帳號管理 API 的封裝：列出、新增、啟用與停用。 */
import { toQueryString, type ListQuery, type PagedResult } from '@/shared/table/dataTable';
import type { DataScope } from '@/shared/types/authTypes';
import { requestJson } from './apiClient';

/** 帳號清單中的一筆，對應後端 UserResponse。 */
export interface UserSummary {
  /** 識別碼。 */ id: number;
  /** 電子郵件。 */ email: string;
  /** 顯示名稱。 */ displayName: string;
  /** 角色；尚未指派為 null。 */ roleId: number | null;
  /** 角色名稱。 */ roleName: string | null;
  /** 資料範圍。 */ dataScope: DataScope;
  /** 是否啟用。 */ isActive: boolean;
  /** 建立時間（ISO 8601）。 */ createdAt: string;
}

/** 新增帳號的內容。 */
export interface NewUser {
  /** 電子郵件。 */ email: string;
  /** 顯示名稱。 */ displayName: string;
  /** 初始密碼（12～128 字）。 */ password: string;
  /** 角色；可先不指派。 */ roleId: number | null;
  /** 資料範圍；不可超過操作者自己的範圍。 */ dataScope: DataScope;
}

/** 帳號列表可排序的欄位代號，與後端一致。 */
export type UserSort = 'id' | 'email' | 'display_name' | 'created_at';

/**
 * 依列表條件查詢帳號；關鍵字比對電子郵件與顯示名稱。
 * @param input 列表條件與取消用的訊號。
 * @returns 這一頁的帳號與總筆數。
 */
export function listUsersApi({ query, signal }: { query: ListQuery; signal?: AbortSignal }): Promise<PagedResult<UserSummary>> {
  return requestJson<PagedResult<UserSummary>>({ url: `/api/users${toQueryString(query)}`, signal, fallback: '無法取得帳號清單' });
}

/**
 * 新增帳號。
 * @param user 帳號內容。
 * @returns 新帳號。
 */
export function createUserApi(user: NewUser): Promise<UserSummary> {
  return requestJson<UserSummary>({ url: '/api/users', method: 'POST', body: user, fallback: '新增帳號失敗' });
}

/**
 * 啟用或停用帳號。
 * @param input 帳號與是否啟用。
 */
export function setUserActiveApi({ id, isActive }: { id: number; isActive: boolean }): Promise<void> {
  return requestJson<void>({ url: `/api/users/${id}/active`, method: 'PUT', body: { isActive }, fallback: '更新帳號狀態失敗' });
}
