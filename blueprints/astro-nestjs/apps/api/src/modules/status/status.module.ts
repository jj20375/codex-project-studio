/** @file 組裝服務狀態模組的 HTTP、業務與資料層。 */
import { Module } from '@nestjs/common';
import { StatusController } from './status.controller';
import { StatusRepository } from './status.repository';
import { StatusService } from './status.service';

/** 將狀態端點註冊到應用程式。 */
@Module({ controllers: [StatusController], providers: [StatusService, StatusRepository] })
export class StatusModule {}
