/** @file 提供 {{name.kebab}} 的 HTTP 入口；路由為 api/{{param.route}}（kebab-case 複數、不加版本號），錯誤一律以 ApiProblem 回傳並帶 errorCode。 */
import { Controller, Get, Inject, Param, ParseIntPipe, Query } from '@nestjs/common';
import { ApiProblem } from '../../common/api-problem';
import { parseListQuery, type PagedResult } from '../../common/list-query';
import { {{name.pascal}}Service, type {{name.pascal}}Item } from './{{name.kebab}}.service';

/** 可排序的欄位代號（snake_case），與 Service 的排序對應。 */
const sortable = ['id', 'name'] as const;

/** 把 /api/{{param.route}} 的 HTTP 請求交由業務層處理。 */
@Controller('{{param.route}}')
export class {{name.pascal}}Controller {
  constructor(@Inject({{name.pascal}}Service) private readonly service: {{name.pascal}}Service) {}

  /** 依 keyword、page、pageSize（預設 20、上限 200）、sort、desc 查詢，回傳 { total, page, pageSize, items }。 */
  @Get() list(@Query() raw: Record<string, unknown>): PagedResult<{{name.pascal}}Item> {
    return this.service.list(parseListQuery({ raw, sortable }));
  }

  /** 取得一筆資料；找不到回 404（errorCode：{{name.snake}}.not_found）。 */
  @Get(':id') get(@Param('id', ParseIntPipe) id: number): {{name.pascal}}Item {
    const item = this.service.find(id);
    if (!item)
      throw new ApiProblem({
        status: 404,
        errorCode: '{{name.snake}}.not_found',
        title: '找不到這筆資料',
      });
    return item;
  }
}
