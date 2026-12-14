/** @file C# using 排序：規則與 dotnet format 一致（System 優先、逐段不分大小寫）、只處理開頭第一段一般 using、保留換行與註解；展開專案代號時只有在 using 行用到專案命名空間的檔案才排序，且對任何專案名稱的結果都已排序。 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { before, test } from 'node:test';
import { needsUsingSort, sortUsings } from '../apps/api/src/csharp-usings';

/** 需要 API 的環境設定才能載入（config 在載入時一次解析）。 */
let expandProjectFile: typeof import('../apps/api/src/blueprints').expandProjectFile;
before(async () => {
  for (const [key, value] of Object.entries({
    DB_PASSWORD: 'test', ADMIN_PASSWORD: 'test-password', SESSION_SECRET: 's'.repeat(32),
    RUNNER_SECRET: 'r'.repeat(32), LOCAL_FILES_SECRET: 'l'.repeat(32), DATA_DIR: '/tmp/csharp-usings-api', WORKSPACE_DIR: '/tmp/csharp-usings-ws',
  })) process.env[key] ??= value;
  ({ expandProjectFile } = await import('../apps/api/src/blueprints'));
});

/** 藍圖資料夾。 */
const blueprint = 'blueprints/aspnet-astro-vue';

/** 取出檔案開頭連續 using 行的命名空間。 @param text 檔案文字。 @returns 命名空間清單。 */
function usingsOf(text: string): string[] {
  const names: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const match = /^using\s+([\w{}.]+)\s*;/.exec(line);
    if (match) names.push(match[1]);
    else if (names.length) break;
  }
  return names;
}

test('sortUsings：System 優先，其餘逐段不分大小寫；較短的命名空間在前', () => {
  const sorted = sortUsings([
    'using Xunit;', 'using Microsoft.EntityFrameworkCore;', 'using System.Text;', 'using AcmePortal.Api.Modules.Orders.Data;',
    'using AcmePortal.Api.Modules.Orders;', 'using System;', 'using microsoft.AspNetCore.Mvc;', 'using Foo.Bar;', 'using FooBar;', '', 'namespace X;',
  ].join('\n'));
  assert.deepEqual(usingsOf(sorted), [
    'System', 'System.Text', 'AcmePortal.Api.Modules.Orders', 'AcmePortal.Api.Modules.Orders.Data', 'Foo.Bar', 'FooBar',
    'microsoft.AspNetCore.Mvc', 'Microsoft.EntityFrameworkCore', 'Xunit',
  ]);
  assert.ok(sorted.endsWith('\n\nnamespace X;'));
});

test('sortUsings：保留 CRLF 與行尾註解、已排序時原樣回傳、只處理開頭第一段，別名與 static 結束這一段', () => {
  const crlf = 'using Microsoft.AspNetCore.Mvc; // 控制器\r\nusing Acme.Api;\r\n\r\nnamespace Acme;\r\n';
  assert.equal(sortUsings(crlf), 'using Acme.Api;\r\nusing Microsoft.AspNetCore.Mvc; // 控制器\r\n\r\nnamespace Acme;\r\n');
  const sorted = 'using A;\nusing B;\n\nnamespace X;\n';
  assert.equal(sortUsings(sorted), sorted);
  assert.equal(sortUsings('using Only;\n'), 'using Only;\n');
  const mixed = 'using Z;\nusing A;\nusing static System.Math;\nusing M;\nusing B;\n';
  assert.equal(sortUsings(mixed), 'using A;\nusing Z;\nusing static System.Math;\nusing M;\nusing B;\n');
  const lateUsing = 'namespace X;\nusing Z;\nusing A;\n';
  assert.equal(sortUsings(lateUsing), lateUsing, 'namespace 之後的 using 不處理');
  assert.equal(sortUsings('/** 說明 */\nusing Z;\nusing A;\n'), '/** 說明 */\nusing A;\nusing Z;\n');
});

test('範本檔的 using 含尚未展開的 {{name.pascal}} 時仍能排序，專案命名空間內的先後不變', () => {
  const text = 'using Microsoft.EntityFrameworkCore;\nusing AcmePortal.Api.Modules.{{name.pascal}}.Data;\nusing AcmePortal.Api.Modules.{{name.pascal}};\n\nnamespace X;\n';
  assert.deepEqual(usingsOf(sortUsings(text)), ['AcmePortal.Api.Modules.{{name.pascal}}', 'AcmePortal.Api.Modules.{{name.pascal}}.Data', 'Microsoft.EntityFrameworkCore']);
});

test('needsUsingSort：只有 C# 檔案或範本的 using 行用到專案命名空間才需要', () => {
  assert.equal(needsUsingSort({ path: 'a/B.cs', text: 'using System;\nusing {{projectName.pascal}}.Api;\n' }), true);
  assert.equal(needsUsingSort({ path: '.studio/recipes/x/B.cs.tpl', text: 'using {{projectName.pascal}}.Api;\n' }), true);
  assert.equal(needsUsingSort({ path: 'a/B.cs', text: 'using System;\nnamespace {{projectName.pascal}}.Api;\n' }), false, '只有 namespace 用到不需要');
  assert.equal(needsUsingSort({ path: 'a/B.ts', text: 'using {{projectName.pascal}}.Api;\n' }), false);
});

test('expandProjectFile：藍圖的 C# 檔案與功能範本對各種專案名稱展開後 using 都已排序；沒用到專案命名空間的檔案不動', async () => {
  const withProject = [
    'apps/api/Api/Modules/Accounts/AuthController.cs', 'apps/api/Api.Tests/Infrastructure/DataModelConventionTests.cs',
    '.studio/recipes/api-module/Repository.cs.tpl', '.studio/recipes/api-module/ServiceTests.cs.tpl',
  ];
  for (const name of ['acme-portal', 'customer-portal', 'mailer-hub', 'restaurant-pos', 'zoo-portal']) {
    for (const path of withProject) {
      const source = await readFile(join(blueprint, path), 'utf8');
      const names = usingsOf(expandProjectFile({ path, text: source, name }));
      assert.ok(names.length >= 1, path);
      assert.deepEqual(names, [...names].sort((a, b) => {
        const system = Number(b.startsWith('System')) - Number(a.startsWith('System'));
        if (system) return system;
        const x = a.split('.').map(part => part.toUpperCase());
        const y = b.split('.').map(part => part.toUpperCase());
        for (let index = 0; index < Math.min(x.length, y.length); index += 1) if (x[index] !== y[index]) return x[index] < y[index] ? -1 : 1;
        return x.length - y.length;
      }), `${name}：${path}`);
    }
  }
  const sample = await readFile(join(blueprint, 'apps/api/Api/Modules/Accounts/AuthController.cs'), 'utf8');
  assert.deepEqual(usingsOf(expandProjectFile({ path: 'apps/api/Api/Modules/Accounts/AuthController.cs', text: sample, name: 'customer-portal' }))[0], 'CustomerPortal.Api.Infrastructure.Auth');
  assert.equal(usingsOf(expandProjectFile({ path: 'apps/api/Api/Modules/Accounts/AuthController.cs', text: sample, name: 'zoo-portal' })).at(-1), 'ZooPortal.Api.Infrastructure.Http');
  const plain = '{{projectName}} 說明\nusing Z;\nusing A;\n';
  assert.equal(expandProjectFile({ path: 'README.md', text: plain, name: 'acme-portal' }), 'acme-portal 說明\nusing Z;\nusing A;\n');
});
