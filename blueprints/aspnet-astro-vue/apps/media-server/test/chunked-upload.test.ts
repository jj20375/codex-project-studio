/** @file 分段上傳（分段上傳能力的模組檔案）：亂序上傳、查詢進度、中斷後續傳、重送相同分段、內容衝突、雜湊不符、分段不齊、API 暫時無法確認後重試，以及取消。 */
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import chunkedUpload from '../src/chunked-upload.ts';
import { issue, pdfBytes, startEnv, type TestEnv } from './helpers.ts';

/** 測試用的分段大小。 */
const chunkSize = 1000;

/**
 * 計算 SHA-256。
 * @param data 內容。
 * @returns 十六進位雜湊。
 */
function sha(data: Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

/**
 * 建立一組分段上傳的工具。
 * @param input 環境與檔案大小。
 * @returns 內容、token 與各端點的呼叫。
 */
function plan({ env, size }: { env: TestEnv; size: number }) {
  const data = pdfBytes(size);
  const { token, payload } = issue({ purpose: 'chunked', size, chunkSize });
  const base = `${env.baseUrl}/media/chunked/${payload.fileId}`;
  const auth = { authorization: `Bearer ${token}` };
  const part = (index: number) => data.subarray(index * chunkSize, Math.min(size, (index + 1) * chunkSize));
  return {
    data, payload,
    status: async () => (await (await fetch(base, { headers: auth })).json()) as { status: string; totalChunks: number; received: number[] },
    put: (index: number, body: Buffer = part(index), hash: string = sha(body)) => fetch(`${base}/chunks/${index}`, { method: 'PUT', headers: { ...auth, 'x-chunk-sha256': hash }, body: new Uint8Array(body) }),
    complete: () => fetch(`${base}/complete`, { method: 'POST', headers: auth }),
    cancel: () => fetch(base, { method: 'DELETE', headers: auth }),
  };
}

describe('分段上傳', () => {
  let env: TestEnv;
  before(async () => { env = await startEnv([chunkedUpload]); });
  after(async () => { await env.close(); });

  test('亂序上傳、中斷後依進度續傳，完成後合併、回呼並可下載', async () => {
    const upload = plan({ env, size: 4500 });
    assert.equal((await upload.put(3)).status, 200);
    assert.equal((await upload.put(0)).status, 200);
    // 模擬中斷：瀏覽器重新整理後只靠進度查詢續傳
    const progress = await upload.status();
    assert.equal(progress.totalChunks, 5);
    assert.deepEqual(progress.received, [0, 3]);
    for (const index of [1, 2, 4]) assert.equal((await upload.put(index)).status, 200);
    assert.equal((await upload.put(1)).status, 200, '重送相同內容視為成功');

    const done = await upload.complete();
    assert.equal(done.status, 200);
    const callback = env.callbacks.find(item => item.fileId === upload.payload.fileId);
    assert.deepEqual(callback?.body, { sizeBytes: 4500, sha256: sha(upload.data) });
    assert.equal((await upload.complete()).status, 200, '重送完成請求得到相同結果');
    assert.equal(await env.storage.size(upload.payload.key), 4500);

    const download = issue({ ...upload.payload, purpose: 'download', size: 0, chunkSize: 0 }).token;
    const file = await fetch(`${env.baseUrl}/media/files/${upload.payload.fileId}?token=${download}`);
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), upload.data);
    assert.equal((await upload.put(0)).status, 409, '完成後不再收分段');
  });

  test('雜湊不符、大小不符、內容衝突與分段不齊都被拒絕', async () => {
    const upload = plan({ env, size: 2500 });
    const first = upload.data.subarray(0, chunkSize);
    assert.equal((await upload.put(0, first, sha(Buffer.from('x')))).status, 400);
    assert.equal((await upload.put(0, first.subarray(0, 999))).status, 400);
    assert.equal((await upload.put(9)).status, 400);
    assert.equal((await upload.put(0)).status, 200);
    const other = Buffer.from(first);
    other[100] = 0;
    assert.equal((await upload.put(0, other)).status, 409);
    const missing = await upload.complete();
    assert.equal(missing.status, 409);
    assert.equal(((await missing.json()) as { errorCode: string }).errorCode, 'media.chunks_missing');
  });

  test('API 暫時無法確認時保留已存的檔案，之後重試完成只補回呼', async () => {
    const upload = plan({ env, size: 1500 });
    await upload.put(0);
    await upload.put(1);
    env.setCallbackStatus(503);
    assert.equal((await upload.complete()).status, 502);
    assert.equal((await upload.status()).status, 'stored');
    env.setCallbackStatus(204);
    assert.equal((await upload.complete()).status, 200);
    assert.equal((await upload.status()).status, 'completed');
  });

  test('取消會刪除分段與未確認的檔案；檔頭不符時不存檔', async () => {
    const upload = plan({ env, size: 1500 });
    await upload.put(0);
    assert.equal((await upload.cancel()).status, 204);
    assert.deepEqual((await upload.status()).received, []);

    const fake = plan({ env, size: 1000 });
    const bytes = Buffer.alloc(1000, 0x20);
    assert.equal((await fake.put(0, bytes)).status, 200);
    assert.equal((await fake.complete()).status, 415);
    assert.equal(await env.storage.size(fake.payload.key), null);
  });

  test('沒有分段 token 時拒絕', async () => {
    const { payload, token } = issue();
    assert.equal((await fetch(`${env.baseUrl}/media/chunked/${payload.fileId}`, { headers: { authorization: `Bearer ${token}` } })).status, 401);
  });
});
