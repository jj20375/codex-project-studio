/** @file 啟動範例 API，開發環境僅監聽本機；所有路由在 /api 之下，錯誤一律回 ProblemDetails 並帶 errorCode。 */
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { ProblemDetailsFilter } from './common/problem-details.filter';

void NestFactory.create(AppModule).then((app) => {
  app.setGlobalPrefix('api');
  app.useGlobalFilters(new ProblemDetailsFilter());
  return app.listen(3001, '127.0.0.1');
});
