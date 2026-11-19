/** @file 啟動範例 API，開發環境僅監聽本機。 */
import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { StatusModule } from './modules/status/status.module';

@Module({ imports: [StatusModule] })
class AppModule {}

void NestFactory.create(AppModule).then((app) => {
  app.setGlobalPrefix('api');
  return app.listen(3001, '127.0.0.1');
});
