/** @file API 錯誤的統一格式：業務錯誤以 ApiProblem 拋出並帶固定的錯誤代號（「資源.原因」snake_case），框架錯誤依狀態碼補上通用代號；前端依代號處理，不比對訊息文字。 */
import { HttpException } from '@nestjs/common';

/** 錯誤代號格式：資源與原因都是 snake_case，以句點分隔（例如 quote.not_found）。 */
const errorCodePattern = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*\.[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/;

/** 帶錯誤代號的 HTTP 錯誤；Service 或 Controller 遇到業務錯誤時拋出。 */
export class ApiProblem extends HttpException {
  /** 錯誤代號，一經使用就不改名，前端依它決定處理方式。 */
  readonly errorCode: string;

  /**
   * @param input HTTP 狀態碼、錯誤代號與給使用者看的繁中說明（不含路徑、憑證或 SQL）。
   */
  constructor({ status, errorCode, title }: { status: number; errorCode: string; title: string }) {
    if (!errorCodePattern.test(errorCode)) throw new Error(`錯誤代號格式不符：${errorCode}`);
    super(title, status);
    this.errorCode = errorCode;
  }
}

/**
 * 框架產生的錯誤（驗證失敗、找不到路由等）依狀態碼補上的通用代號。
 * @param status HTTP 狀態碼。
 * @returns 通用錯誤代號。
 */
export function defaultErrorCode(status: number): string {
  if (status >= 500) return 'server.error';
  const codes: Record<number, string> = {
    400: 'request.invalid',
    401: 'auth.unauthenticated',
    403: 'auth.forbidden',
    404: 'resource.not_found',
    409: 'resource.conflict',
    429: 'request.rate_limited',
  };
  return codes[status] ?? 'request.failed';
}
