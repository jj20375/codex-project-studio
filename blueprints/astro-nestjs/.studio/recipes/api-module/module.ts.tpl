/** @file 組裝 {{name.kebab}} 的 HTTP 與業務層。 */
import { Module } from '@nestjs/common';
import { {{name.pascal}}Controller } from './{{name.kebab}}.controller';
import { {{name.pascal}}Service } from './{{name.kebab}}.service';

/** 註冊至 AppModule 後啟用此功能的路由。 */
@Module({ controllers: [{{name.pascal}}Controller], providers: [{{name.pascal}}Service] })
export class {{name.pascal}}Module {}
