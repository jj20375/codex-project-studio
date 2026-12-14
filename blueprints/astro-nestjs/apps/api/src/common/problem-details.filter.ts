/** @file 把所有例外轉成 ProblemDetails（application/problem+json）並帶 errorCode；500 類錯誤只回通用說明，不洩漏堆疊、路徑或 SQL。 */
import {
  Catch,
  HttpException,
  HttpStatus,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import { ApiProblem, defaultErrorCode } from './api-problem';

/** 錯誤回應的內容（RFC 9457 加上 errorCode）。 */
export interface ProblemBody {
  /** 錯誤類型；沒有專屬說明頁時固定 about:blank。 */
  type: string;
  /** 給使用者看的說明。 */
  title: string;
  /** HTTP 狀態碼。 */
  status: number;
  /** 錯誤代號（「資源.原因」）。 */
  errorCode: string;
}

/** 回應物件中這裡用到的部分；避免依賴 Express 的型別。 */
interface ProblemResponse {
  status(code: number): ProblemResponse;
  type(contentType: string): ProblemResponse;
  json(body: ProblemBody): unknown;
}

/**
 * 依例外產生錯誤回應內容。
 * @param exception 任何被拋出的值。
 * @returns 錯誤回應內容。
 */
export function toProblem(exception: unknown): ProblemBody {
  if (!(exception instanceof HttpException) || exception.getStatus() >= 500) {
    const status =
      exception instanceof HttpException ? exception.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;
    return {
      type: 'about:blank',
      title: '伺服器發生錯誤，請稍後再試',
      status,
      errorCode: defaultErrorCode(status),
    };
  }
  const status = exception.getStatus();
  const errorCode =
    exception instanceof ApiProblem ? exception.errorCode : defaultErrorCode(status);
  return { type: 'about:blank', title: exception.message, status, errorCode };
}

/** 全域例外過濾器，在 main.ts 以 useGlobalFilters 註冊。 */
@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  /** 輸出 ProblemDetails；500 類錯誤另外寫入伺服器紀錄供排查。 */
  catch(exception: unknown, host: ArgumentsHost) {
    const problem = toProblem(exception);
    if (problem.status >= 500) console.error(exception);
    host
      .switchToHttp()
      .getResponse<ProblemResponse>()
      .status(problem.status)
      .type('application/problem+json')
      .json(problem);
  }
}
