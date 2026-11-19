/** @file 驗證 TS/JS、C#、Python 的引用擷取：各種語法、註解與字串中的假引用、相對與模組引用的分類。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { extractImports, languageOf, maskSource } from '../packages/studio-kit/src/imports';

/** 把擷取結果轉成 [名稱, 行數, 種類] 方便比對。 @param input 路徑與原文。 @returns 簡化結果。 */
const refs = (input: { path: string; text: string }) => extractImports(input)?.map(ref => [ref.specifier, ref.line, ref.kind]);

test('依副檔名判斷語言，不支援的回傳 null', () => {
  assert.equal(languageOf('src/a.tsx'), 'script');
  assert.equal(languageOf('src/a.cjs'), 'script');
  assert.equal(languageOf('src/A.cs'), 'csharp');
  assert.equal(languageOf('app/a.py'), 'python');
  assert.equal(languageOf('src/App.vue'), null);
  assert.equal(extractImports({ path: 'src/App.vue', text: "import a from './a'" }), null);
});

test('遮蔽註解時保留換行與字元位置', () => {
  const text = 'a // 註解\n/* x\ny */b';
  const masked = maskSource({ text, language: 'script' });
  assert.equal(masked.length, text.length);
  assert.equal(masked.split('\n').length, 3);
  assert.ok(!masked.includes('註解') && masked.endsWith('b'));
});

test('TS/JS 擷取 import、export from、動態 import 與 require，忽略註解，字串中的 // 不當成註解', () => {
  const text = [
    "import a from './a';",
    "import type { B } from '../b';",
    'import {',
    '  c,',
    "} from '@app/c';",
    "import './side.css';",
    "export * from './d';",
    "export { e } from './e';",
    "const f = await import('./f');",
    "const g = require('g');",
    "// import h from './h';",
    "/* import i from './i'; */",
    "const url = 'http://example.com'; import j from './j';",
  ].join('\n');
  assert.deepEqual(refs({ path: 'src/x.ts', text }), [
    ['./a', 1, 'path'], ['../b', 2, 'path'], ['@app/c', 3, 'module'], ['./side.css', 6, 'path'],
    ['./d', 7, 'path'], ['./e', 8, 'path'], ['./f', 9, 'path'], ['g', 10, 'module'], ['./j', 13, 'path'],
  ]);
});

test('C# 擷取各種 using，忽略註解、逐字字串與 using 宣告', () => {
  const text = [
    'using System;',
    'global using MyApp.Shared;',
    'using static MyApp.Infrastructure.Db;',
    'using Data = MyApp.Infrastructure.Data;',
    '// using MyApp.Fake;',
    '/* using MyApp.Fake2; */',
    'var sql = @"',
    'using MyApp.Fake3;',
    '";',
    'using var stream = Open();',
  ].join('\n');
  assert.deepEqual(refs({ path: 'src/A.cs', text }), [
    ['System', 1, 'module'], ['MyApp.Shared', 2, 'module'], ['MyApp.Infrastructure.Db', 3, 'module'], ['MyApp.Infrastructure.Data', 4, 'module'],
  ]);
});

test('Python 擷取 import 與 from，相對引用標為 path，忽略註解與三引號字串', () => {
  const text = [
    'import os, sys as system',
    'import app.services.orders',
    'from app.repositories import db',
    'from .models import Order',
    'from .. import config, utils',
    '# import fake',
    '"""',
    'import fake_doc',
    '"""',
  ].join('\n');
  assert.deepEqual(refs({ path: 'app/views/orders.py', text }), [
    ['os', 1, 'module'], ['sys', 1, 'module'], ['app.services.orders', 2, 'module'], ['app.repositories', 3, 'module'],
    ['.models', 4, 'path'], ['..config', 5, 'path'], ['..utils', 5, 'path'],
  ]);
});

test('Python 括號包住的多行 from import 擷取全部名稱，行數為 from 所在行', () => {
  const text = [
    'from .. import (',
    '    infrastructure,  # 註解',
    '    services as svc,',
    ')',
    'from app.x import (',
    '    a,',
    '    b)',
    'import os',
  ].join('\n');
  assert.deepEqual(refs({ path: 'app/a.py', text }), [
    ['..infrastructure', 1, 'path'], ['..services', 1, 'path'], ['app.x', 5, 'module'], ['os', 8, 'module'],
  ]);
});
