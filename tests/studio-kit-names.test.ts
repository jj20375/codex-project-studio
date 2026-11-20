/** @file 驗證功能名稱的五種寫法與旗標名稱轉換，以及拒絕不合格的名稱。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { camelFromKebab, kebabFromCamel, nameVariants } from '../packages/studio-kit/src/names';

test('kebab-case 名稱轉成五種寫法', () => {
  assert.deepEqual(nameVariants('customer-orders'), { kebab: 'customer-orders', camel: 'customerOrders', pascal: 'CustomerOrders', snake: 'customer_orders', constant: 'CUSTOMER_ORDERS' });
  assert.deepEqual(nameVariants('v2-api'), { kebab: 'v2-api', camel: 'v2Api', pascal: 'V2Api', snake: 'v2_api', constant: 'V2_API' });
  assert.deepEqual(nameVariants('order-2fa'), { kebab: 'order-2fa', camel: 'order2fa', pascal: 'Order2fa', snake: 'order_2fa', constant: 'ORDER_2FA' });
});

test('拒絕非 kebab-case 與超過 64 字的名稱', () => {
  for (const name of ['CustomerOrders', 'customer_orders', '-orders', 'orders-', '2orders', '', 'a--b']) assert.equal(nameVariants(name), null, name);
  assert.equal(nameVariants('a'.repeat(65)), null);
  assert.ok(nameVariants('a'.repeat(64)));
});

test('旗標與參數代號互轉', () => {
  assert.equal(camelFromKebab('with-tests'), 'withTests');
  assert.equal(camelFromKebab('route'), 'route');
  assert.equal(kebabFromCamel('withTests'), 'with-tests');
  assert.equal(kebabFromCamel('rootNamespace'), 'root-namespace');
});
