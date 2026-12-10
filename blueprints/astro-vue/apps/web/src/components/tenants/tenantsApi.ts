/** @file 租戶管理 API 的封裝；只有平台管理員能使用。 */
import { listPermissionsApi, type Permission } from '../accessApi';
import { requestJson } from '../apiClient';

/** 租戶，對應後端 TenantResponse。 */
export interface Tenant {
  /** 識別碼。 */ id: number;
  /** 名稱。 */ name: string;
  /** 是否啟用；停用後該租戶的帳號無法登入。 */ isActive: boolean;
  /** 權限上限；null 代表不限制。 */ permissionCeiling: string[] | null;
  /** 帳號數。 */ userCount: number;
  /** 建立時間。 */ createdAt: string;
}

/** 新增租戶與第一位管理員的內容。 */
export interface NewTenant {
  /** 租戶名稱。 */ name: string;
  /** 管理員電子郵件。 */ adminEmail: string;
  /** 管理員顯示名稱。 */ adminDisplayName: string;
  /** 管理員初始密碼。 */ adminPassword: string;
}

/** 修改租戶的內容。 */
export interface TenantInput {
  /** 名稱。 */ name: string;
  /** 是否啟用。 */ isActive: boolean;
  /** 權限上限；null 代表不限制。 */ permissionCeiling: string[] | null;
}

/**
 * 列出租戶。
 * @returns 租戶清單。
 */
export function listTenantsApi(): Promise<Tenant[]> {
  return requestJson<Tenant[]>({ url: '/api/tenants', fallback: '無法取得租戶清單' });
}

/**
 * 租戶可用的權限目錄（平台管理員設定權限上限用）。
 * @returns 權限清單。
 */
export function listTenantPermissionsApi(): Promise<Permission[]> {
  return listPermissionsApi({ url: '/api/tenants/permissions' });
}

/**
 * 新增租戶與它的第一位管理員。
 * @param tenant 內容。
 * @returns 新租戶。
 */
export function createTenantApi(tenant: NewTenant): Promise<Tenant> {
  return requestJson<Tenant>({ url: '/api/tenants', method: 'POST', body: tenant, fallback: '新增租戶失敗' });
}

/**
 * 修改租戶。
 * @param input 租戶與新的內容。
 * @returns 修改後的租戶。
 */
export function updateTenantApi({ id, tenant }: { id: number; tenant: TenantInput }): Promise<Tenant> {
  return requestJson<Tenant>({ url: `/api/tenants/${id}`, method: 'PUT', body: tenant, fallback: '修改租戶失敗' });
}
