/** @file 組合 {{name.kebab}} 功能的 controller 與 service。 */
import { Module } from '@nestjs/common';
import { {{name.pascal}}Controller } from './{{name.kebab}}.controller';
import { {{name.pascal}}Service } from './{{name.kebab}}.service';

/** {{name.pascal}} 功能模組。 */
@Module({ controllers: [{{name.pascal}}Controller], providers: [{{name.pascal}}Service] })
export class {{name.pascal}}Module {}
