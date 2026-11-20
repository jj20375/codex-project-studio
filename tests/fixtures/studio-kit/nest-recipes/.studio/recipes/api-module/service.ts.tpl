/** @file {{name.kebab}} 的業務規則。 */
import { Injectable } from '@nestjs/common';

/** {{name.pascal}} 功能的業務邏輯。 */
@Injectable()
export class {{name.pascal}}Service {
  /** 回傳功能狀態。 */
  status() {
    return { feature: '{{name.kebab}}', ready: true };
  }
}
