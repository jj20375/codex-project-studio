/** @file 角色、權限目錄與帳號授權 API 的封裝。權限代號一律來自後端的權限目錄，畫面不自行發明。 */
import { requestJson } from './apiClient';
import type { DataScope } from '@/shared/types/authTypes';

/** 權限目錄中的一個權限，對應後端 PermissionResponse。 */
export interface Permission {
  /** 權限代號（資源.操作）。 */ code: string;
  /** 資源代號。 */ resource: string;
  /** 資源顯示名稱。 */ resourceName: string;
  /** 操作顯示名稱。 */ actionName: string;
}

/** 角色，對應後端 RoleResponse。 */
export interface Role {
  /** 識別碼。 */ id: number;
  /** 名稱。 */ name: string;
  /** 說明。 */ description: string | null;
  /** 預設角色代號；自訂角色為 null。 */ seedKey: string | null;
  /** 系統管理員角色不能修改或刪除。 */ isLocked: boolean;
  /** 權限代號。 */ permissions: string[];
  /** 使用中的帳號數。 */ userCount: number;
}

/** 新增或修改角色的內容。 */
export interface RoleInput {
  /** 名稱。 */ name: string;
  /** 說明。 */ description: string | null;
  /** 權限代號；只能包含自己擁有的權限。 */ permissions: string[];
}

/** 個人加權或禁止，對應後端 GrantResponse。 */
export interface Grant {
  /** 識別碼。 */ id: number;
  /** 權限代號。 */ permissionCode: string;
  /** grant 加權、deny 禁止。 */ effect: 'grant' | 'deny';
  /** 原因。 */ reason: string | null;
  /** 到期時間（ISO 8601）；永久有效為 null。 */ expiresAt: string | null;
  /** 撤銷時間；未撤銷為 null。 */ revokedAt: string | null;
  /** 建立時間。 */ createdAt: string;
  /** 目前是否生效。 */ isEffective: boolean;
}

/** 帳號的授權設定與有效權限，對應後端 UserAccessResponse。 */
export interface UserAccess {
  /** 帳號。 */ userId: number;
  /** 電子郵件。 */ email: string;
  /** 顯示名稱。 */ displayName: string;
  /** 是否啟用；停用的帳號沒有有效權限。 */ isActive: boolean;
  /** 角色。 */ roleId: number | null;
  /** 資料範圍。 */ dataScope: DataScope;
  /** 個人加權與禁止，新的在前。 */ grants: Grant[];
  /** 合併後的有效權限。 */ effectivePermissions: string[];
}

/** 新增個人授權的內容。 */
export interface GrantInput {
  /** 權限代號。 */ permissionCode: string;
  /** grant 加權、deny 禁止。 */ effect: 'grant' | 'deny';
  /** 原因。 */ reason: string | null;
  /** 到期時間（ISO 8601）；永久有效為 null。 */ expiresAt: string | null;
}

/**
 * 取得權限目錄。
 * @param input 權限目錄的位址（租戶管理使用平台專用的位址）與取消用的訊號。
 * @returns 權限清單。
 */
export function listPermissionsApi({ url = '/api/permissions', signal }: { url?: string; signal?: AbortSignal } = {}): Promise<Permission[]> {
  return requestJson<Permission[]>({ url, signal, fallback: '無法取得權限目錄' });
}

/**
 * 列出角色。
 * @param input 取消用的訊號。
 * @returns 角色清單。
 */
export function listRolesApi({ signal }: { signal?: AbortSignal } = {}): Promise<Role[]> {
  return requestJson<Role[]>({ url: '/api/roles', signal, fallback: '無法取得角色清單' });
}

/**
 * 新增或修改角色。
 * @param input 角色識別碼（新增時為 null）與內容。
 * @returns 儲存後的角色。
 */
export function saveRoleApi({ id, role }: { id: number | null; role: RoleInput }): Promise<Role> {
  return requestJson<Role>({ url: id === null ? '/api/roles' : `/api/roles/${id}`, method: id === null ? 'POST' : 'PUT', body: role, fallback: '儲存角色失敗' });
}

/**
 * 刪除角色。
 * @param id 角色。
 */
export function deleteRoleApi(id: number): Promise<void> {
  return requestJson<void>({ url: `/api/roles/${id}`, method: 'DELETE', fallback: '刪除角色失敗' });
}

/**
 * 取得帳號的授權設定。
 * @param input 帳號與取消用的訊號。
 * @returns 授權內容。
 */
export function fetchUserAccessApi({ userId, signal }: { userId: number; signal?: AbortSignal }): Promise<UserAccess> {
  return requestJson<UserAccess>({ url: `/api/users/${userId}/access`, signal, fallback: '無法取得帳號授權' });
}

/**
 * 調整帳號的角色與資料範圍。
 * @param input 帳號、角色與資料範圍。
 * @returns 調整後的授權內容。
 */
export function updateUserAccessApi({ userId, roleId, dataScope }: { userId: number; roleId: number | null; dataScope: DataScope }): Promise<UserAccess> {
  return requestJson<UserAccess>({ url: `/api/users/${userId}/access`, method: 'PUT', body: { roleId, dataScope }, fallback: '調整授權失敗' });
}

/**
 * 新增個人加權或禁止。
 * @param input 帳號與授權內容。
 * @returns 新增後的授權內容。
 */
export function addGrantApi({ userId, grant }: { userId: number; grant: GrantInput }): Promise<UserAccess> {
  return requestJson<UserAccess>({ url: `/api/users/${userId}/grants`, method: 'POST', body: grant, fallback: '新增授權失敗' });
}

/**
 * 撤銷個人加權或禁止。
 * @param input 帳號與授權識別碼。
 * @returns 撤銷後的授權內容。
 */
export function revokeGrantApi({ userId, grantId }: { userId: number; grantId: number }): Promise<UserAccess> {
  return requestJson<UserAccess>({ url: `/api/users/${userId}/grants/${grantId}`, method: 'DELETE', fallback: '撤銷授權失敗' });
}
