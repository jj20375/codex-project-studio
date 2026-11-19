/** @file 提供範例的本機狀態資料，之後可在此層接入資料庫。 */
import { Injectable } from '@nestjs/common';

/** 封裝服務狀態的讀取來源。 */
@Injectable()
export class StatusRepository {
  /** 此範例在程序啟動完成時即可接受請求。 */
  available() {
    return true;
  }
}
