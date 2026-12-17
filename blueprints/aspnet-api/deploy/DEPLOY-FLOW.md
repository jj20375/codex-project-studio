# 部署流程

這個資料夾是藍圖內建的部署機制。同一套腳本可以部署到開發機、demo 機與正式機，環境之間的差異只放在 `deploy/.env.<環境>`。
每支腳本都有 `.sh`（macOS、Linux）與 `.ps1`（Windows）兩個版本，參數相同；下文以 `.sh` 為例，Windows 把 `--environment=demo` 寫成 `-Environment demo`，其餘參數也改成 `-Migrate`、`-Bootstrap` 這種寫法。

| 檔案 | 用途 | 可以改嗎 |
| --- | --- | --- |
| `deploy.conf` | 專案設定：映像名稱、資料庫名稱、健康檢查（不含秘密，進版控） | 可以 |
| `compose.yaml` | 部署用的服務組成（api、web） | 可以 |
| `nginx/default.conf.template` | web 容器的 nginx：靜態檔與 `/api` 轉送 | 可以 |
| `.env.<環境>.example` | 各環境設定的範本（進版控，不放真正的秘密） | 可以 |
| `.env.<環境>` | 各環境真正的設定與秘密（**不進版控**） | 在每台主機上填 |
| `deploy`、`dc`、`backup`、`restore`、`ensure-shared-db`、`repair-after-wakeup`、`compose-lib`（`.sh`／`.ps1`）、`shared-db/compose*.yaml` | 共用腳本 | 藍圖固定檔，不可修改；有問題請回報到藍圖，升級時一起修正 |
| `export-images`（`.sh`／`.ps1`） | 離線交付：打包映像（勾選「離線交付」才有） | 藍圖固定檔 |
| `iis/web.config` | 多站單一入口：IIS 反向代理設定（勾選「多站單一入口／IIS」才有） | 依主機修改 |
| `host/nginx-site.conf.example` | 單站部署：主機 nginx 處理 HTTPS 的範例（勾選「單站 Docker 部署」才有） | 複製後修改 |
| `nginx/dev-proxy.conf.template` | 本機模擬前置代理，驗證子路徑部署（勾選「同網域子路徑部署」才有） | 可以 |
| `modules/<名稱>.conf`、`.compose.yaml`、`.env.example` | 勾選能力帶來的服務（例如受控附件的 `media`）：映像與備份 volume、compose 服務、環境設定範本；`modules/db-<資料庫>.conf` 是建案時選的資料庫種類 | 隨能力升級，原則上不要改 |
| `nginx/locations/<名稱>.conf.template` | 勾選能力帶來的 nginx 轉送規則（例如 `/media/`） | 隨能力升級 |

第一次在 macOS／Linux 執行前，先給腳本執行權限：`chmod +x deploy/*.sh`（或每次用 `bash deploy/deploy.sh …` 執行）。
Windows 若出現「因為這個系統上已停用指令碼執行」，在同一個視窗執行 `Set-ExecutionPolicy -Scope Process Bypass` 後再執行。

## 架構

```
瀏覽器 ──> [前置代理：IIS 或主機 nginx，可選] ──> web（nginx，WEB_BIND:WEB_PORT）──/api──> api（ASP.NET）──> 共用資料庫（MariaDB／PostgreSQL／SQL Server）
```

- **web**：提供前端靜態檔，並把 `/api/` 轉給 api；瀏覽器永遠同源呼叫 API。
- **api**：不對外開放 port，只有 web 連得到。
- **共用資料庫**：一台主機每種資料庫一個，各專案用自己的資料庫與帳號（`deploy.conf` 的 `DB_NAME`、`DB_USER`）。主機上還沒有時，部署加 `--start-shared-db` 會建立一個。

### 資料庫種類

資料庫在建案時選定，寫在 `deploy/modules/db-<資料庫>.conf` 的 `DB_ENGINE`；部署腳本依它決定建庫、備份與還原的方式，API 依它選用 EF Core provider 並組成連線字串（`compose.yaml` 傳入 `Database__Host`、`Database__Name`、`Database__User`、`Database__Password`）。

| 資料庫 | 預設 container／network | `--start-shared-db` 使用 | 管理者帳號 | 備份檔 |
| --- | --- | --- | --- | --- |
| MariaDB 11.4 | `shared-mariadb`／`shared-db` | `shared-db/compose.yaml` | root | `backups/mariadb/<庫名>_<時間>.sql.gz`（mariadb-dump） |
| PostgreSQL 16 | `shared-postgresql`／`shared-db-postgresql` | `shared-db/compose.postgresql.yaml` | postgres | `backups/postgresql/<庫名>_<時間>.sql.gz`（pg_dump） |
| SQL Server 2022 | `shared-sqlserver`／`shared-db-sqlserver` | `shared-db/compose.sqlserver.yaml` | sa | `backups/sqlserver/<庫名>_<時間>.bak.gz`（BACKUP DATABASE … COPY_ONLY） |

- `deploy/.env.<環境>` 的 `SHARED_DB_CONTAINER`、`SHARED_DB_NETWORK` 留空時用上表的預設名稱；主機上的共用資料庫名稱不同時填既有的名稱。
- PostgreSQL：本專案帳號是資料庫的擁有者；備份以 `--no-owner` 匯出，還原時以本專案帳號匯入，可還原到不同主機或不同帳號。
- SQL Server：微軟只提供 linux/amd64 映像，主機須為 x86_64（Apple Silicon 開發機由 Docker Desktop 的 Rosetta 模擬，速度較慢）。`DB_ROOT_PASSWORD`（sa）須至少 8 字，且包含大寫、小寫、數字、符號其中三種，部署前會檢查。`--start-shared-db` 建立的是 Developer 版（只限開發與測試），正式環境請用已授權的版本（`SHARED_DB_EDITION`）或既有的 SQL Server。資料庫定序為 `Chinese_Taiwan_Stroke_90_CI_AS_SC`（繁中筆劃排序、不分大小寫，支援 Unicode 補充字元）。還原時會把資料庫使用者重新對應到這台主機的登入帳號。

### 能力模組（deploy/modules/）

勾選需要額外服務的能力時（例如「受控附件」帶來檔案服務 `media-server`），設定放在 `deploy/modules/`，腳本自動合併，不用改 `compose.yaml` 或 `deploy.conf`：

- `<名稱>.compose.yaml` 與 `deploy/compose.yaml` 一起使用（`dc.sh`、部署、備份都會帶上）。
- `<名稱>.conf` 的 `APP_IMAGES`、`BASE_IMAGES`、`BACKUP_VOLUMES` 接在 `deploy.conf` 的同名設定後面：一起建置、打包、備份與還原。
- `<名稱>.env.example` 列出模組需要的環境設定。每次部署時，`deploy/.env.<環境>` 還沒有的 key 會自動補上，值為 `change-me` 的密碼與金鑰自動產生隨機值；要調整時改 `deploy/.env.<環境>`。

受控附件的檔案預設存在 `media-data` volume，已列在 `BACKUP_VOLUMES`，`backup.sh`／`restore.sh` 會與資料庫一起處理。改用外部 S3 相容儲存（`MEDIA_STORAGE=s3`）時，檔案的備份由該儲存負責。

勾選「即時推送」時，SignalR 的連線路徑是 `/api/hubs/`，沿用同源的 `/api` 與路徑前綴，不需要新的 port 或服務；web 的 nginx 由 `nginx/locations/realtime.conf.template` 允許 WebSocket 升級。前置代理也要放行 WebSocket：主機 nginx 見 `host/nginx-site.conf.example` 的 `/api/hubs/` 區塊，IIS 需安裝「WebSocket 通訊協定」功能（沒有時自動改用長輪詢）。目前只支援單一 API 實例；要跑多個 API 實例時須另加 Redis backplane。

勾選「公開網站」時，`deploy/.env.<環境>` 會補上 `PUBLIC_SITE_URL`（對外網址，建置時寫進 canonical 與 sitemap，改了要重新建置）與 `PUBLIC_SITE_TENANT_ID`（啟用多組織時，公開網站顯示哪個租戶的內容）。掛在子路徑時，搜尋引擎只讀網域根目錄的 `robots.txt`，需由前置網站自己提供。

## 三個環境

| 環境 | 映像來源 | 典型用途 |
| --- | --- | --- |
| `development` | 這台主機建置（`DEPLOY_MODE=build`） | 開發機上跑完整的 Docker 版本，驗證部署本身 |
| `demo` | 載入打包好的映像（`DEPLOY_MODE=offline`） | 內網 demo 機，常掛在 IIS 的子路徑下 |
| `production` | 載入打包好的映像，或正式機能連網時直接建置 | 正式機 |

## 第一次部署

1. 執行 `./deploy/deploy.sh --environment=demo`。第一次會從範本建立 `deploy/.env.demo`，自動產生本專案的資料庫密碼與登入金鑰，然後停下來。
2. 打開 `deploy/.env.demo`，確認以下設定：
   - `SHARED_DB_CONTAINER`、`SHARED_DB_NETWORK`、`DB_ROOT_PASSWORD`：主機上共用資料庫的 container、network（留空用預設名稱，見「資料庫種類」）與管理者密碼（向主機維護者確認）。
   - `WEB_PORT`：同一台主機上每個專案都要不同。
   - `OUTER_BASE_PATH`：掛在網域根目錄時留空；掛在子路徑（例如 IIS 應用程式別名）時填 `/專案代號`。
   - `BOOTSTRAP_ADMIN_EMAIL`、`BOOTSTRAP_ADMIN_PASSWORD`：第一個管理員帳號。
3. 再執行一次，全新資料庫要加 `--bootstrap`：
   ```bash
   ./deploy/deploy.sh --environment=demo --bootstrap
   ```
   腳本依序做這些事：
   1. 檢查設定，例如非開發環境不可留範例值、密碼字元、路徑前綴格式。
   2. 準備映像：建置，或載入 tar。
   3. 在共用資料庫建立本專案的資料庫與帳號。
   4. 以一次性容器套用 migration，並建立管理員。
   5. 啟動服務，等到 `HEALTH_URL` 回報資料庫正常。
4. 登入後立刻修改管理員密碼，並把 `.env.demo` 的 `BOOTSTRAP_ADMIN_PASSWORD` 清空。

## 平常更新

```bash
./deploy/backup.sh                                  # 有 schema 變更時先備份
./deploy/deploy.sh --environment=demo               # 程式更新
./deploy/deploy.sh --environment=demo --migrate     # 這一版有新的 migration（腳本偵測到落後時會要求加上）
```

`--migrate` 和 `--bootstrap` 都用一次性容器執行，執行完就結束，不會留在服務設定裡。

## 離線交付（目標機不能連網或不想在目標機建置）

開發機（Apple Silicon 也可以，會建出 linux/amd64 映像）：

```bash
./deploy/export-images.sh --environment=demo --tag=20261214-1
```

這會產生 `deploy/dist/<專案代號>-images-<時間>.tar.gz`。打包時用的路徑前綴與標籤，取自 `deploy/.env.demo`；檔案不存在時取自範本。

把以下兩樣交給目標機：

- 專案資料夾，不含 `.git`、`node_modules`、`backups`。
- 這個 tar.gz，放進目標機的 `deploy/dist/`。

**共用資料庫不在打包範圍內**：tar.gz 只有應用程式映像，不含 MariaDB、PostgreSQL、SQL Server 的映像（SQL Server 一個就超過 1.5GB）。目標機要先有可用的共用資料庫，名稱填在 `.env.demo` 的 `SHARED_DB_CONTAINER`、`SHARED_DB_NETWORK`；或是事先在可連網的機器上 `docker save` 該資料庫映像，帶到目標機 `docker load` 後，再用 `--start-shared-db` 建立。

目標機的 `.env.demo` 要寫上同一個 `IMAGE_TAG`，然後執行：

```bash
./deploy/deploy.sh --environment=demo --offline
```

**回退**：目標機保留了上一版的映像時，不用重新載入：

```bash
./deploy/deploy.sh --environment=demo --offline --skip-image-load --image-tag=<上一版標籤>
```

資料庫 schema 若已升級，先用 `./deploy/restore.sh` 還原升級前的備份。

## 掛在子路徑（同網域子路徑部署、多站單一入口／IIS）

- `OUTER_BASE_PATH=/專案代號` 會在**建置前端時**寫進靜態檔。這個值也記在映像標籤 `app.base-path`；與 `.env` 不一致時，部署會停下來，要求重新建置。
- API 依同一個值設定 refresh cookie 的 Path，所以掛在子路徑也能正常換發登入。
- 前置代理把前綴剝掉後轉給 `WEB_PORT`。IIS 的設定見 `iis/web.config`；本機可以用 dev-proxy 模擬：
  ```bash
  ./deploy/dc.sh --profile dev-proxy up -d dev-proxy
  # 開啟 http://127.0.0.1:<DEV_PROXY_PORT>/<專案代號>/
  ```
- 前置代理在另一台主機時，設定 `WEB_BIND=0.0.0.0`，並把 `TRUSTED_PROXY_CIDR` 設成那一台的 IP 加 `/32`。這樣登入限流與稽核紀錄才拿得到使用者的真實 IP。
- 只用 `http://<IP>` 直接存取（沒有 HTTPS）時，`REFRESH_COOKIE_SECURE=false`，否則每 15 分鐘就會被登出。

### HTTPS 前置代理（有登入功能的專案必看）

前置代理（IIS、主機上的 nginx、雲端負載平衡）負責 HTTPS、再以 http 轉給 `WEB_PORT` 時，API 看到的是 `http://…`，瀏覽器送來的 `Origin` 卻是 `https://…`。換發登入（`/api/auth/refresh`）為了擋跨站請求會比對兩者，對不上就回 403：

- **症狀**：登入正常，但大約 15 分鐘（access token 到期）後被登出；重新整理頁面也會回到登入頁。瀏覽器開發者工具看得到 `auth/refresh` 回 403。
- **設定**（每個以 HTTPS 對外的環境都要做）：
  1. 在 `deploy/.env.<環境>` 設定 `AUTH_ALLOWED_ORIGIN=https://<對外網域>`（有非標準 port 時加上 `:port`；不含路徑前綴、結尾不加 `/`）。
  2. 取消 `deploy/compose.yaml` 中 api 的 `Auth__AllowedOrigins__0` 那一行的註解（只需做一次，之後各環境都要有 `AUTH_ALLOWED_ORIGIN`，沒設時部署會直接停下來提醒）。
  3. 重新部署：`./deploy/deploy.sh --environment=<環境>`。
- **驗證**（不需要登入；`<前綴>` 是 `OUTER_BASE_PATH`，沒有就省略）：
  ```bash
  curl -s -o /dev/null -w '%{http_code}\n' -X POST -H 'X-Requested-With: fetch' \
    -H 'Origin: https://<對外網域>' https://<對外網域><前綴>/api/auth/refresh
  ```
  回 `401`（沒有登入 Cookie）代表來源檢查已通過；回 `403` 代表還沒設好，或網址與 `AUTH_ALLOWED_ORIGIN` 不一致（http／https、port、有無 www 都要相同）。
- IIS 的 ARR 預設會改寫 Host；`iis/web.config` 已設定保留原本的 Host，不要關掉。直接以 `http://<IP>:<port>` 存取時不需要這項設定。

## 備份與還原

```bash
./deploy/backup.sh                       # 資料庫 → backups/<資料庫種類>/，BACKUP_VOLUMES → backups/volumes/
./deploy/restore.sh                      # 還原最新一組（會要求輸入 yes）
./deploy/restore.sh --db-file=<路徑>     # 還原指定的備份（.sql.gz；SQL Server 為 .bak.gz），例如從別台機器搬來
./deploy/deploy.sh --environment=production --restore-backup   # 新機器：先還原再啟動
```

- 備份只處理本專案的資料庫，不碰共用資料庫上其他專案的資料庫。備份檔只能還原到同一種資料庫。
- 勾選能力帶來的 volume（例如受控附件的 `media-data`）由 `deploy/modules/*.conf` 自動加入備份與還原；資料庫與檔案請一起還原，避免附件紀錄與檔案對不上。
- 舊備份保留 `BACKUP_KEEP_DAYS` 天（預設 7）。
- 可用 crontab 或 Windows 工作排程器每天執行；範例見 `backup.sh`／`backup.ps1` 的檔頭。

## 維運

```bash
./deploy/dc.sh ps
./deploy/dc.sh logs -f api
./deploy/dc.sh restart
./deploy/repair-after-wakeup.sh      # 主機或 VM 睡眠甦醒後：校正時鐘、重啟服務並等待就緒
```

## 排錯

| 症狀 | 原因與處理 |
| --- | --- |
| `找不到執行中的共用 MariaDB`（或 PostgreSQL、SQL Server） | `SHARED_DB_CONTAINER` 填錯，或主機還沒有共用資料庫。確認 `docker ps`，或加 `--start-shared-db` 建立一個 |
| `無法以管理者帳號連線共用…` | `DB_ROOT_PASSWORD` 與共用資料庫的管理者密碼不一致 |
| 共用 SQL Server 啟動後立刻結束 | sa 密碼不符合複雜度，或主機不是 x86_64。看 `docker logs <container>` |
| `資料庫 schema 落後於這個版本的程式` | 先 `backup.sh`，再加 `--migrate` |
| `以路徑前綴「…」建置，但 OUTER_BASE_PATH 是「…」` | 改了前綴卻沒有重新建置。用 `--build`，或重新 `export-images --environment=<環境>` |
| 載入的映像在目標機 `exec format error` | 映像架構不對。用 `export-images` 重新打包，它會強制建出 linux/amd64 |
| 服務在預期時間內沒有就緒 | `./deploy/dc.sh logs --tail=100 api`。常見原因：登入金鑰仍是範例值（API 拒絕啟動）、資料庫帳號密碼不符 |
| 經 IIS 登入後過一陣子被登出 | 以 HTTPS 對外卻沒設 `AUTH_ALLOWED_ORIGIN`（見「HTTPS 前置代理」，`auth/refresh` 回 403）；用 http 存取卻要求 Secure cookie（設 `REFRESH_COOKIE_SECURE=false`）；或 `OUTER_BASE_PATH` 與 IIS 別名不同 |
| 即時推送一直顯示重新連線、通知要等很久才出現 | 前置代理沒有放行 WebSocket，或讀取逾時太短。依上面「能力模組」的說明設定前置代理的 `/api/hubs/` |
| 稽核紀錄的 IP 都一樣 | `TRUSTED_PROXY_CIDR` 沒有涵蓋前置代理的來源 IP。看 `./deploy/dc.sh logs web` 每行開頭的 IP，填回來（加 `/32`） |
