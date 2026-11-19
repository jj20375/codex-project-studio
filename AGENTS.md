# 開發規範

本檔是 Codex Project Studio 自身開發與維護的共同規範，供 AI 與開發者在新增或修改本專案程式前閱讀。這些規範不會預設套用至使用者建立的其他專案；新專案應遵循使用者選擇的範本規範。

## 語言

- 介面文字、註解、README、commit 訊息使用繁體中文；程式識別字使用英文。

## 專案結構

```text
apps/
  web/      Astro 7 + React 19 單一 island；src/components 放元件與前端工具
  api/      NestJS 11 + Sequelize 控制 API；src/ 平鋪，依責任分檔
  runner/   需要獨立權限的背景執行器（如有）
packages/
  studio-kit/ 專案規範檢查工具（studio check），打包成單檔 studio.mjs 放進各專案 .studio/
scripts/    安裝、設定與主機端輔助腳本（.mjs）
tests/      node:test 單元測試（*.test.ts）與整合測試（integration.mjs）
docs/       規劃、規格與驗證紀錄
```

- 根目錄 `package.json` 使用 npm workspaces（`apps/*`、`packages/*`），統一提供 `build`、`check`、`test`、`dev:*`、`db:migrate` 指令。
- 每個容器服務在 `Dockerfile` 以 multi-stage target 區分，`compose.yaml` 只在 `127.0.0.1` 開放 port。

## 命名

- 後端檔案：kebab-case，例如 `workspace.service.ts`、`local-files.ts`。
- React 元件：PascalCase，例如 `ArtifactPanel.tsx`。
- 前端工具模組：camelCase，例如 `taskGroups.ts`。
- 測試：與被測模組同名的 kebab-case，例如 `tests/task-groups.test.ts`。
- 路由集中在 `apps/web/src/components/routes.ts`。

## 程式風格

- 每個檔案第一行：`/** @file <這個檔案負責什麼、安全邊界是什麼> */`。
- 每個 state、prop、interface 欄位、匯出函式都要有繁中 JSDoc，寫「用途或原因」，不寫重複程式碼的描述。
- 函式參數超過一個時使用具名物件參數，例如 `saveFeature({ id, value })`。
- TypeScript 一律 `strict`；不要用 `any`。
- 所有外部輸入（HTTP body、query、模型工具參數）用 zod schema 驗證，集中在 `validation.ts`。
- 錯誤訊息使用者看得懂，且不洩漏路徑、憑證或 SQL。

## 資料庫

- 模型欄位與 migration 共用同一份欄位定義（`db.ts` 的 `tables`）。
- Migration 以 `schema_migrations` 記錄版本（`001_initial`、`002_...`），只新增，不 `sync alter`、不刪資料。

## 安全

- 秘密只放 `.env`，提供 `.env.example`；`.env` 不進版控。
- 容器以非 root、唯讀 root filesystem、`cap_drop: [ALL]` 執行。
- 寫入使用者主機的動作都要先產生清單，由使用者確認後才套用。

## 驗證

修改後必須通過：

```bash
npm run check
npm run build
npm test
```
