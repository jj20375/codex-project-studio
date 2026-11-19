/** @file 提供公開的服務狀態，只向業務層查詢。 */
import { Controller, Get, Inject } from '@nestjs/common';
import { StatusService } from './status.service';

/** 讓前端確認 API 能接收請求。 */
@Controller('status')
export class StatusController {
  constructor(@Inject(StatusService) private readonly service: StatusService) {}

  /** 回傳服務狀態供前端與健康檢查讀取。 */
  @Get() status() {
    return this.service.status();
  }
}
