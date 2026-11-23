/** @file 啟動範例 API，開發環境僅監聽本機。 */
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

void NestFactory.create(AppModule).then((app) => {
  app.setGlobalPrefix('api');
  return app.listen(3001, '127.0.0.1');
});
