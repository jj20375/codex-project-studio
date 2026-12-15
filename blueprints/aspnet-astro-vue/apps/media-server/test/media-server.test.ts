/** @file 檔案服務的單次上傳、下載與內部清除：未授權、過期、用途不符、檔頭不符、超過大小、重複上傳與回呼被拒都必須被擋下，成功時回呼 API 並可用下載 token 讀回（含 Range）。 */
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { matchesFileType } from '../src/file-types.ts';
import { contentDisposition, parseRange } from '../src/server.ts';
import { verifyToken } from '../src/tokens.ts';
import { callbackSecret, issue, pdfBytes, startEnv, tokenSecret, type TestEnv } from './helpers.ts';

/**
 * 以上傳 token 送出單次上傳。
 * @param input 環境、檔案 id、token 與內容。
 * @returns 回應。
 */
function upload({ env, fileId, token, body }: { env: TestEnv; fileId: string; token: string; body: Buffer }): Promise<Response> {
  return fetch(`${env.baseUrl}/media/uploads/${fileId}`, { method: 'PUT', headers: { authorization: `Bearer ${token}` }, body: new Uint8Array(body) });
}

describe('單次上傳與下載', () => {
  let env: TestEnv;
  before(async () => { env = await startEnv(); });
  after(async () => { await env.close(); });

  test('上傳成功後回呼 API，並可用下載 token 讀回完整內容與指定範圍', async () => {
    const { token, payload } = issue();
    const body = pdfBytes(5000);
    const response = await upload({ env, fileId: payload.fileId, token, body });
    assert.equal(response.status, 201);
    const sha256 = createHash('sha256').update(body).digest('hex');
    const callback = env.callbacks.find(item => item.fileId === payload.fileId);
    assert.deepEqual(callback?.body, { sizeBytes: 5000, sha256 });
    assert.equal(callback?.secret, callbackSecret);

    const download = issue({ ...payload, purpose: 'download', size: 0 }).token;
    const full = await fetch(`${env.baseUrl}/media/files/${payload.fileId}?token=${download}`);
    assert.equal(full.status, 200);
    assert.match(full.headers.get('content-disposition') ?? '', /^attachment; filename=".*"; filename\*=UTF-8''%E5%A0%B1/);
    assert.equal(full.headers.get('x-content-type-options'), 'nosniff');
    assert.deepEqual(Buffer.from(await full.arrayBuffer()), body);

    const partial = await fetch(`${env.baseUrl}/media/files/${payload.fileId}?token=${download}`, { headers: { range: 'bytes=100-199' } });
    assert.equal(partial.status, 206);
    assert.equal(partial.headers.get('content-range'), 'bytes 100-199/5000');
    assert.deepEqual(Buffer.from(await partial.arrayBuffer()), body.subarray(100, 200));
  });

  test('沒有 token、token 過期、簽章錯誤或用途不符時拒絕上傳與下載', async () => {
    const { token, payload } = issue();
    const body = pdfBytes(100);
    assert.equal((await fetch(`${env.baseUrl}/media/uploads/${payload.fileId}`, { method: 'PUT', body: new Uint8Array(body) })).status, 401);
    assert.equal((await upload({ env, fileId: payload.fileId, token: issue({ ...payload, exp: Math.floor(Date.now() / 1000) - 1 }).token, body })).status, 401);
    assert.equal((await upload({ env, fileId: payload.fileId, token: `${token.split('.')[0]}.AAAA`, body })).status, 401);
    assert.equal((await upload({ env, fileId: payload.fileId, token: issue({ ...payload, purpose: 'download' }).token, body })).status, 401);
    assert.equal((await upload({ env, fileId: issue().payload.fileId, token, body })).status, 401, 'token 不能拿去上傳別的檔案');
    assert.equal((await fetch(`${env.baseUrl}/media/files/${payload.fileId}?token=${token}`)).status, 401, '上傳 token 不能下載');
    assert.equal((await fetch(`${env.baseUrl}/media/files/${payload.fileId}`)).status, 401);
  });

  test('檔頭與副檔名不符、超過大小上限時拒絕，且不留下檔案', async () => {
    const png = issue({ ext: 'pdf' });
    const fake = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    assert.equal((await upload({ env, fileId: png.payload.fileId, token: png.token, body: fake })).status, 415);
    assert.equal(await env.storage.size(png.payload.key), null);

    const small = issue({ size: 1000 });
    assert.equal((await upload({ env, fileId: small.payload.fileId, token: small.token, body: pdfBytes(1001) })).status, 413);
    assert.equal(await env.storage.size(small.payload.key), null);
  });

  test('同一個檔案不能重複上傳；API 拒絕確認時移除已存的檔案', async () => {
    const first = issue();
    assert.equal((await upload({ env, fileId: first.payload.fileId, token: first.token, body: pdfBytes(200) })).status, 201);
    const again = await upload({ env, fileId: first.payload.fileId, token: first.token, body: pdfBytes(300) });
    assert.equal(again.status, 409);

    env.setCallbackStatus(409);
    const rejected = issue();
    const response = await upload({ env, fileId: rejected.payload.fileId, token: rejected.token, body: pdfBytes(200) });
    env.setCallbackStatus(204);
    assert.equal(response.status, 409);
    assert.equal(((await response.json()) as { errorCode: string }).errorCode, 'media.not_accepted');
    assert.equal(await env.storage.size(rejected.payload.key), null);
  });

  test('內部清除需要回呼秘密', async () => {
    const { token, payload } = issue();
    assert.equal((await upload({ env, fileId: payload.fileId, token, body: pdfBytes(200) })).status, 201);
    const purge = (secret: string) => fetch(`${env.baseUrl}/internal/objects/purge`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-media-callback-secret': secret }, body: JSON.stringify({ keys: [payload.key] }) });
    assert.equal((await purge('wrong-secret')).status, 401);
    assert.notEqual(await env.storage.size(payload.key), null);
    assert.equal((await purge(callbackSecret)).status, 200);
    assert.equal(await env.storage.size(payload.key), null);
  });
});

describe('工具函式', () => {
  test('Range 解析', () => {
    assert.equal(parseRange({ header: undefined, size: 10 }), undefined);
    assert.deepEqual(parseRange({ header: 'bytes=2-5', size: 10 }), { start: 2, end: 5 });
    assert.deepEqual(parseRange({ header: 'bytes=8-', size: 10 }), { start: 8, end: 9 });
    assert.deepEqual(parseRange({ header: 'bytes=-3', size: 10 }), { start: 7, end: 9 });
    assert.equal(parseRange({ header: 'bytes=10-12', size: 10 }), null);
    assert.equal(parseRange({ header: 'bytes=1-2,4-5', size: 10 }), null);
  });

  test('下載檔名不會注入標頭，並保留中文', () => {
    assert.equal(contentDisposition({ name: 'a"b\r\n.pdf', inline: false }), `attachment; filename="a_b__.pdf"; filename*=UTF-8''a%22b%0D%0A.pdf`);
    assert.match(contentDisposition({ name: '圖.png', inline: true }), /^inline; /);
  });

  test('檔頭比對', () => {
    assert.equal(matchesFileType({ ext: 'pdf', head: Buffer.from('%PDF-1.4') }), true);
    assert.equal(matchesFileType({ ext: 'png', head: Buffer.from('%PDF-1.4') }), false);
    assert.equal(matchesFileType({ ext: 'exe', head: Buffer.from('MZ') }), false);
    assert.equal(matchesFileType({ ext: 'csv', head: Buffer.from('名稱,數量\n蘋果,3\n') }), true);
    assert.equal(matchesFileType({ ext: 'txt', head: Buffer.from([0x41, 0x00, 0x42]) }), false);
    assert.equal(matchesFileType({ ext: 'constructor', head: Buffer.from('x') }), false);
  });

  test('token 驗證拒絕被竄改的內容', () => {
    const { token, payload } = issue();
    const [body, signature] = token.split('.');
    const forged = Buffer.from(JSON.stringify({ ...payload, size: 10 ** 12 })).toString('base64url');
    assert.equal(verifyToken({ token: `${forged}.${signature}`, secret: tokenSecret, purposes: ['upload'], fileId: payload.fileId }), null);
    assert.notEqual(verifyToken({ token: `${body}.${signature}`, secret: tokenSecret, purposes: ['upload'], fileId: payload.fileId }), null);
  });
});
