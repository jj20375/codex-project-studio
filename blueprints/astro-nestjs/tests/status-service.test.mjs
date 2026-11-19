/** @file 驗證服務狀態的回傳契約，不需要連線資料庫。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { StatusRepository } from '../apps/api/dist/modules/status/status.repository.js';
import { StatusService } from '../apps/api/dist/modules/status/status.service.js';

test('服務回傳專案代號及可用狀態', () => {
  const service = new StatusService(new StatusRepository());
  assert.deepEqual(service.status(), { project: '{{projectName}}', available: true });
});
