/** @file 組合後端模組；新增功能由 studio new 在標記處註冊。 */
import { Module } from '@nestjs/common';
import { StatusModule } from './modules/status/status.module';
// studio:module-imports

/** 後端根模組，彙整各功能模組。 */
@Module({
  imports: [
    StatusModule,
    // studio:module-list
  ],
})
export class AppModule {}
