/** @file 組合前端需要的狀態資訊，不依賴 HTTP 細節。 */
import { Inject, Injectable } from '@nestjs/common';
import { StatusRepository } from './status.repository';

/** 界定 API 對外回傳的服務狀態。 */
@Injectable()
export class StatusService {
  constructor(@Inject(StatusRepository) private readonly repository: StatusRepository) {}

  /** 回傳專案代號與目前是否可用。 */
  status() {
    return { project: '{{projectName}}', available: this.repository.available() };
  }
}
