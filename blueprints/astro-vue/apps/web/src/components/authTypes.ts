/** @file 登入相關的型別，供 authApi、sessionStore 與畫面共用，避免模組互相引用。 */

/** 資料範圍代碼與顯示文字，與後端 DataScope 一致；由小到大排列。 */
export const dataScopes = { own: '只有自己', department: '所屬部門', department_tree: '所屬部門與下層', tenant: '全公司' } as const;

/** 資料範圍代碼。 */
export type DataScope = keyof typeof dataScopes;

/** 目前登入者，對應後端 CurrentUserResponse。 */
export interface CurrentUser {
  /** 識別碼。 */ id: number;
  /** 電子郵件。 */ email: string;
  /** 顯示名稱。 */ displayName: string;
  /** 角色名稱；尚未指派角色為 null。 */ roleName: string | null;
  /** 資料範圍。 */ dataScope: DataScope;
  /** 目前的有效權限，用來決定畫面要顯示哪些功能；真正的權限檢查一律在後端。 */ permissions: string[];
  /** 是否為平台帳號（啟用多組織且不屬於任何租戶），只能管理租戶。 */ isPlatform: boolean;
}

/** 登入或換發成功的回應，對應後端 SessionResponse；refresh token 不在這裡，它只存在 HttpOnly Cookie。 */
export interface SessionResponse {
  /** 短效的 access token，只放記憶體，以 Authorization 標頭送出。 */ accessToken: string;
  /** access token 到期時間（ISO 8601，UTC）。 */ expiresAt: string;
  /** 登入者資料與權限。 */ user: CurrentUser;
}
