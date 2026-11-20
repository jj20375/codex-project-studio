/** @file 提供 {{name.kebab}} 的 HTTP 入口，只處理請求與回應。 */
import { Controller, Get, Inject } from '@nestjs/common';
import { {{name.pascal}}Service } from './{{name.kebab}}.service';

/** 把 /{{param.route}} 的請求交給業務層。 */
@Controller('{{param.route}}')
export class {{name.pascal}}Controller {
  constructor(@Inject({{name.pascal}}Service) private readonly service: {{name.pascal}}Service) {}

  /** 回傳功能狀態，供開發期間確認路由已註冊。 */
  @Get()
  status() {
    return this.service.status();
  }
}
