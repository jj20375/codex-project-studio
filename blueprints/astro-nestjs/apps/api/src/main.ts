/** @file 啟動範例 API，預設只監聽本機（容器內由 HOST=0.0.0.0 開放給同一 compose 網路的 nginx）；所有路由在 /api 之下，錯誤一律回 ProblemDetails 並帶 errorCode。 */
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { ProblemDetailsFilter } from './common/problem-details.filter';

void NestFactory.create(AppModule).then((app) => {
  app.setGlobalPrefix('api');
  app.useGlobalFilters(new ProblemDetailsFilter());
  return app.listen(Number(process.env.PORT ?? 3001), process.env.HOST ?? '127.0.0.1');
});
