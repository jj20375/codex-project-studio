/** @file 提供 {{name.kebab}} 的 HTTP 入口。 */
import { Controller, Get, Inject } from '@nestjs/common';
import { {{name.pascal}}Service } from './{{name.kebab}}.service';

/** 把 /{{param.route}} 的 HTTP 請求交由業務層處理。 */
@Controller('{{param.route}}')
export class {{name.pascal}}Controller {
  constructor(@Inject({{name.pascal}}Service) private readonly service: {{name.pascal}}Service) {}

  /** 回傳功能狀態，供開發期間驗證路由註冊。 */
  @Get() status() {
    return this.service.status();
  }
}
