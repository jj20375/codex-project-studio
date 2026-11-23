/** @file 定義 {{name.kebab}} 的業務服務。 */
import { Injectable } from '@nestjs/common';

/** 讓 HTTP 層透過同一入口取得功能狀態。 */
@Injectable()
export class {{name.pascal}}Service {
  /** 回傳功能代號，供新增功能時驗證接線。 */
  status() {
    return { feature: '{{name.kebab}}' };
  }
}
