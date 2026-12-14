/** @file 驗證錯誤回應的 errorCode 與列表查詢條件的驗證規則，不需要啟動伺服器。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NotFoundException } from '@nestjs/common';
import { ApiProblem } from '../apps/api/dist/common/api-problem.js';
import { parseListQuery } from '../apps/api/dist/common/list-query.js';
import { toProblem } from '../apps/api/dist/common/problem-details.filter.js';

test('業務錯誤保留自己的錯誤代號與說明', () => {
  const problem = toProblem(
    new ApiProblem({ status: 404, errorCode: 'quote.not_found', title: '找不到報價單' }),
  );
  assert.deepEqual(problem, {
    type: 'about:blank',
    title: '找不到報價單',
    status: 404,
    errorCode: 'quote.not_found',
  });
});

test('框架錯誤依狀態碼補上通用代號', () => {
  assert.equal(toProblem(new NotFoundException()).errorCode, 'resource.not_found');
});

test('未預期的錯誤只回通用說明，不洩漏內部訊息', () => {
  const problem = toProblem(new Error('connect ECONNREFUSED 10.0.0.5:3306'));
  assert.equal(problem.status, 500);
  assert.equal(problem.errorCode, 'server.error');
  assert.doesNotMatch(problem.title, /ECONNREFUSED/);
});

test('錯誤代號必須是「資源.原因」的 snake_case', () => {
  assert.throws(() => new ApiProblem({ status: 404, errorCode: 'QuoteNotFound', title: '找不到' }));
});

test('列表條件套用預設值', () => {
  assert.deepEqual(parseListQuery({ raw: {}, sortable: ['id'] }), {
    keyword: null,
    page: 1,
    pageSize: 20,
    sort: null,
    desc: false,
  });
});

test('列表條件讀取關鍵字、分頁與排序', () => {
  const query = parseListQuery({
    raw: { keyword: ' 王 ', page: '3', pageSize: '50', sort: 'created_at', desc: 'true' },
    sortable: ['id', 'created_at'],
  });
  assert.deepEqual(query, { keyword: '王', page: 3, pageSize: 50, sort: 'created_at', desc: true });
});

test('超過上限或不支援的排序回 400 request.invalid', () => {
  for (const raw of [{ pageSize: '500' }, { page: '0' }, { sort: 'password' }, { desc: 'yes' }]) {
    assert.throws(
      () => parseListQuery({ raw, sortable: ['id'] }),
      (error) =>
        error instanceof ApiProblem &&
        error.getStatus() === 400 &&
        error.errorCode === 'request.invalid',
    );
  }
});
