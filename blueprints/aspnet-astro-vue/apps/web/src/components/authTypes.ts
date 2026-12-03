/** @file 登入相關的型別，供 authApi、sessionStore 與畫面共用，避免模組互相引用。 */

/** 目前登入者，對應後端 CurrentUserResponse。 */
export interface CurrentUser {
  /** 識別碼。 */ id: number;
  /** 電子郵件。 */ email: string;
  /** 顯示名稱。 */ displayName: string;
  /** 角色代號。 */ role: string;
  /** 角色擁有的權限，用來決定畫面要顯示哪些功能；真正的權限檢查一律在後端。 */ permissions: string[];
}

/** 登入或換發成功的回應，對應後端 SessionResponse；refresh token 不在這裡，它只存在 HttpOnly Cookie。 */
export interface SessionResponse {
  /** 短效的 access token，只放記憶體，以 Authorization 標頭送出。 */ accessToken: string;
  /** access token 到期時間（ISO 8601，UTC）。 */ expiresAt: string;
  /** 登入者資料與權限。 */ user: CurrentUser;
}
