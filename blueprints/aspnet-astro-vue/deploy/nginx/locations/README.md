# web 容器的額外轉送規則

勾選的能力需要經由 web（nginx）對外提供路徑時，把規則放在這裡，檔名為 `<名稱>.conf.template`，內容是 `location` 區塊。

- 前端映像建置時，這個資料夾會整個複製到 `/etc/nginx/templates/locations/`，容器啟動時代入環境變數後輸出到 `/etc/nginx/conf.d/locations/`，再由 `deploy/nginx/default.conf.template` 的 `include` 載入。
- 只有 `NGINX_ENVSUBST_FILTER`（見 `apps/web/Dockerfile`）列出的變數會被代入，nginx 自己的 `$uri` 等變數維持原樣。
- 這個說明檔本身不會被載入；資料夾不能刪除，否則前端映像無法建置。
