/** @file 帳號管理 API 的封裝：列出、新增、啟用與停用。 */
import { requestJson } from './apiClient';
import type { DataScope } from './authTypes';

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

/**
 * 列出帳號。
 * @param input 取消用的訊號。
 * @returns 帳號清單。
 */
export function listUsersApi({ signal }: { signal?: AbortSignal } = {}): Promise<UserSummary[]> {
  return requestJson<UserSummary[]>({ url: '/api/users', signal, fallback: '無法取得帳號清單' });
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
