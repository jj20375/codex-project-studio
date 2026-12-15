# 檔案服務（apps/media-server）

勾選「受控附件」能力時加入的服務。檔案本體不經過 API：瀏覽器先向 API 取得上傳授權，再帶 token 直接把檔案送到這裡；
這裡只驗證 token、大小與檔頭並計算雜湊，存好後回呼 API，API 才把附件標成可用。資料庫只存 metadata（`files`、`file_attachments`）。

```text
瀏覽器 ──POST /api/files/uploads──▶ API（檢查權限、類型、大小，建立 uploading 紀錄，簽發 token）
瀏覽器 ──PUT /media/uploads/{id}──▶ 檔案服務（驗 token → 收檔 → 比對檔頭 → 存入，不覆蓋）
檔案服務 ──POST /api/internal/files/{id}/completed──▶ API（核對大小，標成 ready）
瀏覽器 ──GET /api/files/{id}/download-url──▶ API（重新檢查權限，簽發 5 分鐘的下載 token）
瀏覽器 ──GET /media/files/{id}?token=…──▶ 檔案服務（支援 Range）
```

勾選「分段上傳」時另有 `src/chunked-upload.ts`：`GET /media/chunked/{id}` 查進度、`PUT …/chunks/{n}` 送一段（附 `X-Chunk-Sha256`）、
`POST …/complete` 合併並確認、`DELETE /media/chunked/{id}` 取消。分段狀態存在 `MEDIA_DATA_DIR/tmp/chunked/{id}/manifest.json`，不寫資料庫。

## 檔案

| 檔案 | 用途 |
| --- | --- |
| `src/main.ts` | 進入點：讀設定、建立儲存、載入可選模組、定期清理 |
| `src/server.ts` | 路由：單次上傳、下載、健康檢查、內部清除 |
| `src/tokens.ts` | 驗證 API 簽發的 token（與 API 的 `FileTokenService` 同一份契約） |
| `src/file-types.ts` | 允許的類型與檔頭比對（與 API 的 `FileTypes.cs` 一致，API 測試會比對） |
| `src/completion.ts` | 存檔與回呼 API 的共同流程 |
| `src/storage*.ts` | 儲存：`filesystem`（預設，存在 `MEDIA_DATA_DIR/objects`）或 `s3`（S3 相容儲存） |
| `src/cleanup.ts` | 清除逾時的暫存；已作廢的正式檔案由 API 的清理工作經 `/internal/objects/purge` 清除 |

## 本機開發

```bash
cd apps/media-server
npm install
npm run dev     # 讀取專案根目錄的 .env.development-media.local
npm run check   # 型別檢查
npm test        # 測試
```

`.env.development-media.local`（不進版控）至少要有：

```bash
MEDIA_TOKEN_SECRET=<與 API 的 Media__TokenSecret 相同，至少 32 字元>
MEDIA_CALLBACK_SECRET=<與 API 的 Media__CallbackSecret 相同，至少 32 字元>
# 選填：MEDIA_PORT=5100、MEDIA_API_URL=http://127.0.0.1:5080、MEDIA_DATA_DIR=data
```

API 的 `.env.development-api.local` 加上同樣的 `Media__TokenSecret`、`Media__CallbackSecret`；前端開發伺服器會把 `/media` 轉到 `http://127.0.0.1:5100`。

## 部署

`deploy/modules/media.*` 由部署腳本自動帶入：映像 `<專案>-media`、volume `media-data`（backup／restore 一併處理），
秘密第一次部署時自動產生在 `deploy/.env.<環境>`。web 的 nginx 以 `deploy/nginx/locations/media.conf.template` 把 `/media/` 轉到這裡，並對外封鎖 `/api/internal/`。
