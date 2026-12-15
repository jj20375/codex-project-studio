# Codex Project Studio

以聊天建立新專案的個人本機 Codex 工作空間：指定一個含 `AGENTS.md` 的參考專案（範本），Codex 會依範本的資料夾結構、檔案命名與開發規範產生新專案。本專案源自 Codex Workspace（my-codex），移除電商功能後獨立維護。

使用自己的 ChatGPT / Codex 訂閱登入，以官方 `codex app-server` 管理對話；前端採 Astro、React、Tailwind 與 SWR，後端採 NestJS、Sequelize 與 MariaDB。

這個版本是本機 Docker 應用，瀏覽器開啟操作介面，尚未包裝為原生 `.exe` 或 `.AppImage`。每台安裝由一位擁有者使用，不提供共用訂閱的多使用者服務。

## 已實作

- Codex 風格聊天、任務列表、官方模型與推理強度選單、Markdown 回覆與即時串流。
- 裝置碼登入自己的 Codex 帳戶；前端不讀取或保存 access token。
- 可新增、編輯功能 prompt，送出時保存指示快照。
- 專案範本：指定含 `AGENTS.md` 的參考專案，從範本建立的聊天會依其結構、命名與規範產生新專案，完成後匯出到主機的新資料夾。
- 每次最多 10 個附件，每檔 20 MiB：PDF、XLS/XLSX、CSV（UTF-8）、DOC/DOCX、PPT/PPTX、JPG、PNG。支援選擇檔案、拖放至輸入框與直接貼上剪貼簿圖片；上傳後可點擊附件預覽，Office 檔案由 runner 轉為 PDF。後端驗證數量、大小、副檔名與檔案標頭。內容透過工作容器內工具讀取，損壞、加密或掃描文件可能需要額外處理。
- 每個 session 獨立工作目錄、產出檔案列表與下載。
- 每個 session 的官方累積 token 用量，包含輸入、快取輸入、輸出、推理輸出；快取與推理是子集合，不能再加進總數。
- 官方訂閱額度百分比與恢復時刻；未知資料顯示未知。訂閱額度與 token 總數分開。
- 聊天呼叫 `propose_schedule` 建立排程提案，擁有者確認後才啟用。支援單次或至少五分鐘的固定週期；預設排程語意為 Asia/Taipei。介面日期依瀏覽器本機時區顯示。
- MariaDB 持久佇列、限額等待、到期重試、原 thread 接續、取消、重新啟動對帳。
- Windows PowerShell 與 Linux / macOS Bash 的 Docker 安裝腳本。

## 現有這台電腦

沿用主機上的 `shared-mariadb` 容器（主機 port `9529`），使用 `codex_studio` 資料庫與專用帳號 `codex_studio`。既有 root 密碼不寫入專案；應用使用限制在專用資料庫內的帳號。

```bash
docker compose up -d --build --wait
```

開啟 <http://localhost:4337>，登入密碼為本機 `.env` 的 `ADMIN_PASSWORD`。首次登入後進入「帳戶與設定」，按「登入 Codex 訂閱帳戶」，開啟官方驗證頁輸入一次性碼。若未啟用裝置碼登入，請先在 ChatGPT 安全設定啟用。

phpMyAdmin 沿用 <http://localhost:9101>，可查看 `codex_studio`，`codex_studio_test` 為隔離的整合測試資料庫。

若 macOS 的 shell 找不到 `docker-credential-osxkeychain`，先將 `/Applications/Docker.app/Contents/Resources/bin` 加入該 shell 的 PATH。

## 新電腦快速安裝

先安裝並啟動 Docker Desktop（Windows 請使用 Linux containers）或 Docker Engine + Compose v2。需能下載 Docker、npm 與 Python 套件；建議至少 4 GB 可用記憶體及數 GB 可用磁碟。安裝腳本不會自動安裝作業系統層的 Docker。

Linux / macOS：

```bash
bash scripts/install.sh
```

Windows PowerShell：

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\install.ps1
```

預設會一併建立獨立 MariaDB，資料保存於 named volume。腳本只在 `.env` 不存在時產生隨機秘密，既有設定不覆寫。工作空間密碼保存在 `.env` 的 `ADMIN_PASSWORD`。

若使用現有資料庫，先產生並填妥 `.env`，建立專用 DB 與帳號，再使用 `--existing-db`：

```bash
node scripts/configure.mjs
node scripts/bootstrap-existing-db.mjs YOUR_MARIADB_CONTAINER
bash scripts/install.sh --existing-db
```

`bootstrap-existing-db.mjs` 透過容器內的 `MARIADB_ROOT_PASSWORD` 或 `MYSQL_ROOT_PASSWORD` 使用管理員，不會輸出或複製 root 憑證。這個輔助步驟需要 Node 24.15+；只有 Docker 的環境可依安裝腳本的掛載方式執行設定腳本，再由資料庫管理員建立 DB / 帳號。

現有資料庫 Docker 連線使用 `.env` 的 `DOCKER_DB_HOST` 和 `DB_PORT`；預設為 `host.docker.internal:9529`，Linux 由 Compose 的 `host-gateway` 對應。主機的 DB 必須允許此連線。

Windows 使用 `--existing-db`：

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\install.ps1 --existing-db
```

## 持久任務如何續跑

1. 送出前，同一 transaction 保存使用者訊息、原始 prompt、功能 prompt 與附件 ID。
2. 官方 thread ID 在第一次 turn 前落盤。每次派送都有 job ID 與 attempt 標記。
3. `usageLimitExceeded` / `rateLimitExceeded` 使任務進入 `waiting_quota`。優先採官方的相關額度恢復時刻；未知時每五分鐘重新確認，不假設一定五小時。
4. 額度可用時 `thread/resume` 原 thread，再發起新的 turn，要求先讀取歷史與 `PROGRESS.md` 接續。這不是恢復同一條已斷線的推論串流。
5. API 或 runner 重啟後，透過原 turn ID 與派送標記對帳；已完成 turn 不重播。明確中斷的 turn 自動接續，使用者取消則保持取消。
6. 如果送出結果無法確認，標記 `needs_review`，避免盲目重做有副作用的操作。可以檢查原聊天及進度檔後在同一聊天要求繼續。

主機休眠、Docker 關閉或斷網期間不會執行。排程錯過多次週期時，合併補跑一次，避免大量堆積。單一安裝一次執行一個 job；目前 API 必須維持一個副本。

任務中心以聊天 session 合併多次執行；狀態顯示進行中或最近一次執行。Dashboard 的各期任務數以該期有執行的不同 session 計算，同一 session 在不同日期有活動時會在各日期各計一次；排程執行次數另行顯示。任務的「已完成」指官方 turn 回報完成，沒有額外的獨立驗收 agent；仍應檢查實際交付成果。`PROGRESS.md` 是給模型的持久指示，不能保證所有模型回覆都會產出完整進度檔。

## 容器與資料

```text
Browser → Nginx / Astro + React → NestJS API → MariaDB
                                  ↓
                              Codex runner → 官方 app-server
                                  ↓
                         持久工作區 / 附件 / Codex 狀態
```

- 只在主機 `127.0.0.1:4337` 開放介面；API 與 runner 不公開 port。
- runner 不掛載主機家目錄或 Docker socket，不持有資料庫憑證。非 root 執行、root filesystem 唯讀，有程序及記憶體上限。
- Codex 採 `workspace-write` 與 `approvalPolicy: never`，不允許提升到沙盒外操作；允許容器內工作工具連外下載依賴。這是個人可信任任務的環境，不是可接受任意陌生人程式的多租戶隔離平台。
- `codex_state` volume 包含登入快取及官方 rollout，必須與 DB、`uploads`、`workspaces` 一起保存及備份，不要上傳或分享憑證。
- Cookie 為 HttpOnly / SameSite=Strict，寫入驗證來源及自訂 header，登入有限速，下載做 realpath 邊界檢查，前端 CSP 於建置時計算 Astro bootstrap hash。

保留資料停止服務：

```bash
docker compose stop
# 新機含資料庫的安裝則使用：
docker compose -f compose.yaml -f compose.standalone.yaml stop
```

請保留相同 Compose 專案名稱與 volumes。`down -v` 會移除持久資料，不應當作一般重新啟動方式。不要在變更 DB 密碼後直接刪除 `.env` 重新產生，既有 MariaDB volume 的使用者密碼不會跟著變更。

## 套件與開發

需要 Node 24.15+、MariaDB。`npm ci` 使用專案 `.npmrc` 的 peer 相容設定，正式 Docker 版本由 lockfile 固定。

```bash
npm ci
npm run build -w packages/studio-kit
npm run db:migrate
npm run dev:runner
# 另一個終端
npm run dev:api
# 另一個終端
npm run dev:web
```

開發腳本會從專案根目錄 `.env` 載入設定；預設資料保存在 `.runtime/`。

runner 建立專案、驗收與產生功能骨架都需要 `studio.mjs`（由 `packages/studio-kit` 打包）。開發時先執行上面的 `npm run build -w packages/studio-kit`，並在 `.env` 取消註解 `STUDIO_BIN=../../packages/studio-kit/dist/studio.mjs`（路徑相對 `apps/runner`）。`scripts/configure.mjs` 只在 `.env` 不存在時才由 `.env.example` 產生，已有 `.env` 的開發者要自行補上這行。尚未建置或未設定時，建案、發布前試建與功能骨架會回報「找不到 studio.mjs，請先建置 studio-kit 並設定 STUDIO_BIN」；架構驗收為避免洩漏內部資訊，只顯示「無法完成架構驗收…」，請以其他操作的訊息或 runner 的紀錄判斷。Docker 映像已內建，無須設定。Docker 與本機開發的 Codex 狀態是分開的，不會自動複製你主機現有 Codex 登入。

前端開發伺服器使用 `.env` 的 `WEB_PORT`，例如 `4325` 對應 `http://localhost:4325`；`WEB_ORIGIN` 必須填相同的網址，修改後重新啟動前端與 API。連接埠已被使用時，前端會提示錯誤，請釋放該埠或更換設定。

runner 已附 Python、pypdf、openpyxl、python-pptx、python-docx、Pillow、pandas、xlrd、LibreOffice、CJK 字型、git、ripgrep。新增系統套件請修改 Dockerfile，新增常駐 Python 套件請修改 `requirements.txt` 再重建 runner；任務也可在自己的工作區建立 `.venv` 或 `node_modules`。不提供網頁版任意 root 套件安裝器。

正式映像採 Astro 7，適用相同的 Astro / React island 邊界規則；只有單一 React app island，沒有巢狀 hydration。

## 驗證

```bash
npm run check
npm run build
npm test
```

在 macOS / Linux 的開發環境可準備並執行整合測試：

```bash
npm run test:prepare -- YOUR_MARIADB_CONTAINER
npm run test:integration
```

整合測試的藍圖段落會實際執行 studio，請先執行 `npm run build -w packages/studio-kit`；`tests/integration.mjs` 會自行以絕對路徑指定 `STUDIO_BIN`（專案根目錄的 `packages/studio-kit/dist/studio.mjs`）與 `STUDIO_TRUSTED_TYPESCRIPT_DIR`（專案根目錄），不讀取 `.env` 內的相對路徑，檔案不存在時會直接中止並提示建置。

`tests/integration.mjs` 使用 `.runtime/integration.env`、`_test` 專用資料庫與 `tests/fake-codex.mjs`。測試會留下可檢查的 mock 紀錄，不會呼叫真實模型。

本次自動驗證涵蓋：認證、HttpOnly cookie、寫入來源、官方目錄模型驗證、附件簽章與十檔上限、限額等待、API + runner 同時重啟後同 thread 接續、重送用量事件去重、確認排程後才執行、下載和路徑／symlink 邊界。

真實帳戶仍須人工登入。真實推論、各格式文件的模型讀取品質與真實五小時額度恢復，不能用 mock 測試宣稱已通過。Windows 安裝腳本仍需在 Windows 主機實測。

## 官方依據

- [Codex app-server：thread、turn、模型、用量、帳戶及動態工具](https://learn.chatgpt.com/docs/app-server)
- [Codex Authentication：裝置碼登入與容器憑證保存](https://learn.chatgpt.com/docs/auth)
- [Sign in with ChatGPT 的本機開源／個人使用範圍](https://developers.openai.com/cookbook/articles/sign-in-with-chatgpt)

本機個人使用是此版本的範圍；若將來做成收費或遠端代管產品，應重新確認當時官方開放範圍與授權方式。

## 頁面路由

- `/login`：工作空間登入。登入後會返回原本的頁面。
- `/`：新聊天；`/sessions/:sessionId`：已保存的聊天。
- `/jobs`、`/schedules`、`/features`、`/templates`：任務、排程、功能及專案範本管理。
- `/usage`、`/settings`：用量 dashboard 與帳戶設定。

可以重新整理、複製網址，以及使用瀏覽器的上一頁／下一頁。登入仍受工作空間 cookie 保護。

## 連接本機原始資料夾

此功能需要主機執行 Node.js 24；Docker 本身不能替瀏覽器取得任意主機路徑。安裝腳本在主機已有 Node 時會啟動檔案服務。既有安裝請先執行：

```bash
node scripts/configure.mjs
node scripts/start-local-files.mjs
docker compose up -d --build
```

聊天上方會常駐顯示目前 session 的參考資料夾名稱、實際路徑與權限，並提供移除參考與管理入口。切換聊天會切換對應清單。同一聊天以實際路徑／資料夾識別去重，不因尾斜線、別名或不同權限重複加入；同一資料夾可供不同聊天各自參考。既有重複連接啟動時合併，保留清單歷史，權限衝突採唯讀，需更改權限時請先中斷後重連。

新增聊天，按右上角「連接資料夾」，選擇唯讀或允許修改，再透過主機選取視窗或絕對路徑連接。拖入資料夾會開啟連接流程；瀏覽器不會自行把拖入的資料夾變成 Docker 掛載。既有官方 thread 沒有新工具，請在新增聊天使用。

- 可閱讀一般檔案的沙盒副本，再由 AI 提出分類、重新命名、建立資料夾或修改 UTF-8 文字的清單。
- 原檔變更只在按下「確認並套用」後執行；可略過清單。讀取與檔案變更單檔上限 20 MB，文字寫入上限 1 MB；一次清單最多 100 項，單層目錄最多列出 500 個非隱藏項目（`.gitignore`、`.env.example`、`.npmrc`、`.editorconfig` 等設定檔會顯示）。PDF／Office 等副本由 runner 現有文件工具解析，損壞或加密檔案仍可能無法閱讀。
- 連接與清單保存在 `.runtime/local-files/state.json`；文字覆寫的原始內容保存在 `.runtime/local-files/backups/<清單ID>/<操作序號>`。部分失敗不會自動重試，介面列出已完成數量與錯誤；服務在套用途中停止時須人工檢查，不保證整批原子回滾。
- 不跟隨符號連結，不覆寫分類或改名的目的檔；檔案內容與提案時不同就停止。變更不支援硬連結檔案，移動需位於同一檔案系統。中斷連接後，已讀入沙盒的副本仍會保留。
- macOS 選取視窗使用 osascript，Windows 使用 PowerShell FolderBrowserDialog，Linux 使用 zenity；未安裝 zenity 時可在介面輸入主機絕對路徑。Windows 與 Linux 原生選取視窗尚未在本機驗證。
- 關閉網頁不會停止服務。主機重開後要再執行 `node scripts/start-local-files.mjs`，或在 macOS 設定開機自動啟動（見下方）。修改 `scripts/local-files.mjs` 或 `scripts/local-files/` 後，執行中的服務仍是舊程式，要執行 `node scripts/start-local-files.mjs --restart` 才會生效；服務會比對程式指紋，舊版服務回應的錯誤訊息會附上這個提示。啟動 PID 與服務 log 位於 `.runtime/local-files/`。
- macOS 開機自動啟動：執行 `node scripts/local-files-autostart.mjs` 先列出將寫入的 `~/Library/LaunchAgents/com.codex-project-studio.local-files.plist` 內容，確認後加上 `--yes` 套用，`--remove --yes` 移除。設定後由 launchd 在登入時啟動、異常結束時重啟；程式更新後服務會在沒有進行中的請求時自行退出，由 launchd 以新版重啟，約 10 秒內生效。Windows 與 Linux 尚未提供自動啟動。
- 主機服務金鑰 `LOCAL_FILES_SECRET` 僅由 API 使用，不會傳給瀏覽器或 Codex。macOS／Windows 預設綁定 127.0.0.1，Linux 預設綁定 0.0.0.0 以供 Docker host-gateway 存取，可在 `.env` 設定 `LOCAL_FILES_HOST` 與 `LOCAL_FILES_PORT`。變更 port 時也須同步修改 Compose 的 `LOCAL_FILES_URL`。

## 專案範本與建立新專案

讓新專案沿用同一套資料夾結構、檔案命名與開發規範。此功能使用上一節的主機檔案服務，請先執行 `node scripts/start-local-files.mjs`。

工作室根目錄的 `AGENTS.md` 規範 Codex Project Studio 本身，不會預設套用到新專案。建立新專案時，系統使用所選範本資料夾中的 `AGENTS.md`；只有明確選擇工作室資料夾作為範本時，才會參考工作室的規範。例如，可以分別登記 React／NestJS 專案與 Vue／Laravel 專案作為範本，建立聊天時選擇需要的技術架構。

1. 準備範本資料夾，根目錄必須有 `AGENTS.md`（給 AI 與開發者的開發規範）。沒有 `AGENTS.md` 的資料夾不能存成範本。
2. 在「專案範本」頁新增範本，可設定排除樣式，每行一個，例如 `apps/api/src/legacy*`、`docs/**`（`**` 可跨層，`*` 不跨層）。`node_modules`、`.git`、`dist`、`.astro`、`.runtime`、`.env`、`.env.local` 一律排除，被排除的檔案 AI 無法列出或讀取。
3. 在新聊天畫面點「從『範本名稱』建立新專案」，先在對話框勾選這個專案需要的能力（見下方「能力勾選」）。可在「專案存放位置」選擇上層資料夾與資料夾名稱（選填，名稱預設沿用專案代號），按「建立專案聊天」時會先確認位置存在且資料夾尚未存在。專案仍在工作區的隱藏目錄內開發與驗證（沙盒才能安裝套件並執行建置與測試），完成後按「匯出專案」時預填這個位置，不會自動寫入主機。聊天會以唯讀方式連接範本；Codex 會先讀 `AGENTS.md` 與整棵結構（`local_files` 的 `tree`，最多 6 層、2000 筆），向你確認需求並提出資料夾樹，你同意後才在工作區的 `project/` 建立專案，並寫入 `project/AGENTS.md`。
4. 完成後按右上角「匯出專案」，選擇位置並輸入新資料夾名稱（小寫英數、點、底線、連字號）。只會建立全新資料夾，已存在就拒絕，不覆寫任何檔案；`node_modules`、`dist`、`.git`、`.env` 與 `.env.*` 環境變數檔（`.env.example`、`.env.development-api.local.example` 等 `.example` 範本除外）與 symlink 不會匯出。單一專案上限 5000 個檔案、200 MB。

- 範本設定保存在資料庫 `templates` 資料表（migration `005_templates`）；範本內容仍在你的主機資料夾，修改範本後新建立的聊天就會讀到新版。
- 模型工具只能讀取範本與在工作區建立檔案；寫入主機只發生在你按下「匯出專案」時。
- 範本資料夾被移除參考後，該聊天的下一個任務會明確失敗，請從範本重新建立聊天。
- 匯出中途失敗時，已寫入的檔案會保留供檢查，不會自動刪除。
- 匯出不含 `.git`，且寫到主機時不保留執行權限，所以藍圖專案匯出後 Git 提交前檢查（`core.hooksPath` 與 pre-commit）與 Claude Code 掛鉤尚未生效。請在新位置執行 `git init` 與 `node .studio/studio.mjs sync --yes`（需要 Node 24 或更新版本）來還原。
- 確認匯出完整後，可在該範本聊天按「清理專案」，檢視 project/ 直接子項、項目數及容量，再確認刪除。這會刪除工作區內整個 project/，包括未匯出的環境設定、依賴、建置產物及 Git 紀錄；聊天與主機匯出副本不受影響。若清單內容變更或任務未完成，清理會被拒絕。

### 能力勾選

能力目錄定義在 `apps/api/src/capability-catalog.ts`，每項能力有穩定代號、要導入的規範條文、驗證項目、相依與互斥關係。

- 分組：共同開發規範（繁中與命名、完整語意註解、分層與契約同步，三項一律必要）、產品模組（帳號登入、稽核紀錄、角色權限與資料範圍、多公司／多組織、部門樹、受控附件、分段上傳、站內通知、即時推送、公開網站）、入口拓撲（單站 Docker、多站單一入口／IIS，兩者互斥）、交付方式（離線交付）。
- 「入口拓撲」另有「同網域子路徑部署」選配，可搭配單站 Docker 或多站單一入口／IIS。勾選後，新專案需支援各環境分別設定 `OUTER_BASE_PATH`：本機與正式預設留空，從 `/` 進入；共用 demo 網域可填 `/project-name`，前端對外網址帶前綴，外層代理剝除前綴再轉送。兩種模式都可用本機代理驗證，無須子網域。
- 勾選有相依的項目會自動連帶加入並顯示原因，例如「受控附件」會帶入登入、稽核與權限。取消被依賴的項目時會列出受影響的能力，由你決定一併取消或保留。互斥的組合必須先解決才能建立。
- 「專案範本」頁可為每個範本設定各項能力是必要、預設啟用、選配或不提供。設定變更會產生新的設定版本；已建立的聊天保留建立當時的快照（能力目錄版本、範本設定版本與能力代號），存於 `sessions.selection`（migration `006_template_capabilities`）。
- 畫面只負責操作體驗；建立聊天時伺服器會重新解析相依與互斥，不合法的組合回應 400。
- 勾選結果會連同規範條文與驗證項目注入開發者指示，並要求 Codex 把範本名稱、版本與能力代號寫進新專案的 `AGENTS.md`。
- 每項能力標示交付程度：規劃中、僅規範就緒、程式範本待驗證、可建立。「可建立」表示選用的架構藍圖附有通過驗證的程式模組，建立時直接放進專案；其餘項目由 Codex 依規範實作。目前 ASP.NET Core 10 + Astro Vue 系列藍圖 1.3.0 起（最新為 1.7.0），帳號登入、稽核紀錄、角色權限與資料範圍為內建（一律包含），多公司／多組織與部門樹為可勾選模組；1.5.0 起單站 Docker、多站單一入口／IIS、同網域子路徑部署與離線交付也是可建立的模組（astro-nestjs 2.2.0 提供單站 Docker 與離線交付）。能力目錄 1.7.0 與 ASP.NET Core 10 + Astro Vue 完整藍圖 1.6.0 起，受控附件與分段上傳也是可建立的模組（同版的純後端、純前端藍圖與 astro-nestjs 2.3.0 只更新共用部署腳本）（見下方「受控附件與檔案服務」；只在前後端完整藍圖提供，純後端與純前端藍圖不含）。能力目錄 1.8.0 與完整藍圖 1.7.0 起，站內通知、即時推送（SignalR）與公開網站也是可建立的模組（同樣只在前後端完整藍圖提供；同版的純後端、純前端藍圖與 astro-nestjs 2.4.0 只更新共用部署腳本與基礎擴充點）（見下方「站內通知、即時推送與公開網站」）。

### 新專案統一規範

能力目錄 1.5.0 與各藍圖新版（ASP.NET 系列 1.4.0、astro-nestjs 2.1.0）把下列規範寫進共同開發規範，讓用到同樣機制的新專案長得一樣。這些規範只套用到之後建立的專案，既有專案不會自動改變（需要時以「升級到藍圖新版」只更新規範層）。

- **資料庫**：表名 snake_case 複數、欄位 snake_case 由 ORM 轉換；主鍵 bigint 自動遞增，網址需要不可猜的編號時另加 `uuid` 欄位；時間一律 UTC 的 `DATETIME(6)`；每張表都有 `created_at`、`updated_at`，業務表另加 `created_by`、`updated_by`；軟刪除只用 `deleted_at`（與 `deleted_by`），不用 `is_deleted`；每張表與每個欄位都有繁中 `COMMENT`；預設 MariaDB + EF Core。ASP.NET 藍圖由資料層自動寫入稽核欄位與軟刪除，並以測試檢查精度、必要欄位與註解。
- **API**：錯誤一律 ProblemDetails 並帶固定的 `errorCode`（「資源.原因」snake_case，例如 `quote.not_found`），前端依代號處理；路由 `api/<複數>`、kebab-case、不加版本；列表以 `keyword`、`page`、`pageSize`（預設 20、上限 200）、`sort`、`desc` 查詢，回傳 `{ total, page, pageSize, items }`。
- **檔案結構**：每個應用放 `apps/<應用>/`（媒體服務一律 `apps/media-server`），多站台放 `sites/<站台>/`；後端 `Modules/<功能>/`，Repository 與 Entity 放 `Data/`；前端頁面在 `pages/<功能>/`、頁面私有元件在 `_components/`、共用元件在 `app/components/`、API／型別／表格設定在 `shared/`；資料列表一律用藍圖提供的 `DataTable`（TanStack Table），頁面不可手寫表格。
- **環境變數檔**：本機開發用 `.env.<模式>-<應用>.local`（例如 `.env.development-api.local`），部署用 `deploy/.env.<環境>`；真正的設定檔不進版控，另附同名加 `.example` 的範本。
- **AI 規則文件**：`AGENTS.md` 是唯一來源，`studio sync` 產生的 `CLAUDE.md` 只有一行 `@AGENTS.md`。

### 內建部署機制

能力目錄 1.6.0 與各藍圖新版（ASP.NET 系列 1.5.0、astro-nestjs 2.2.0）把部署做成藍圖內建，新專案都帶同一套 `deploy/`：

- **一支指令、三個環境**：`./deploy/deploy.sh --environment=development|demo|production`（Windows 用同名的 `.ps1`，參數相同）。環境差異只放 `deploy/.env.<環境>`（不進版控，第一次執行會從 `.example` 建立並產生隨機密碼），專案差異放 `deploy/deploy.conf`；腳本 `deploy`、`dc`、`compose-lib`、`backup`、`restore`、`ensure-shared-db`、`repair-after-wakeup` 是藍圖固定檔，各專案內容相同。
- **共用 MariaDB**：每台主機一個共用資料庫，`ensure-shared-db` 依專案代號建立本專案自己的資料庫與帳號（例如 `restaurant-pos` → `restaurant_pos`／`restaurant_pos_app`）；主機上還沒有時加 `--start-shared-db` 建立。`--migrate` 以一次性容器套用 migration，`--bootstrap` 另外建立第一個管理員；部署前比對資料庫與程式的 migration，落後時要求加 `--migrate`。
- **模組**：「單站 Docker」附主機 nginx（HTTPS）範例；「多站單一入口／IIS」附 IIS `web.config`，並一併啟用「同網域子路徑部署」（`OUTER_BASE_PATH` 在建置前端時寫入，映像標籤記錄前綴，不符時部署會停下，另附本機 dev-proxy 驗證）；「離線交付」附 `export-images`，在 Mac 上也打包 linux/amd64 映像成單一 tar.gz，目標機以 `--offline` 載入。
- **studio check 的部署檢查**：必要腳本存在、能力模組（`deploy/modules/`）的 `.conf` 與 `.compose.yaml` 成對、`.sh` 與 `.ps1` 成對、`.sh` 以 bash shebang 開頭且為 LF、`.ps1` 為 UTF-8 BOM、每個環境都有 `.example` 範本、`deploy/.env.<環境>` 沒有被加入版控，以及範本裡的密碼、金鑰與連線字串密碼只能留空或 `change-me…`。

### 受控附件與檔案服務

能力目錄 1.7.0、`aspnet-astro-vue` 1.6.0 起，「受控附件」與「分段上傳」是可建立的模組，整理自既有專案的檔案服務（報價系統的 file-server、官網與叫號系統的 media-server）：

- **檔案服務 `apps/media-server`**：Node 24 直接執行 TypeScript，不經過 API 收送檔案本體。API 先檢查權限、類型與大小並簽發限定用途與期限的 token；檔案服務驗證 token、比對檔頭、計算 SHA-256，存好後回呼 API 才標成可用。同一個檔案不可覆蓋，下載支援 Range，暫存與逾時上傳自動清理。儲存預設為 volume，可改 S3 相容物件儲存。
- **API 模組 `Modules/Files`**：標準資料表 `files`、`file_attachments`；附件一律掛在業務資料上，由該業務類型註冊的授權決定能否讀寫，看不到的檔案回 404。刪除為軟刪除，背景工作清除逾時上傳與過期檔案的物件。
- **前端**：共用的 `FileUpload.vue`（進度、取消）與 `filesApi.ts`，「管理 → 檔案庫」為使用範例。勾選分段上傳時，大於 32 MB 的檔案自動分段（每段附 SHA-256）、中斷或重新整理後只補送缺少的分段。
- **部署**：能力自帶 `deploy/modules/media.*`（服務、映像、`media-data` volume 與環境範本）與 nginx `/media/` 轉送規則；部署腳本自動合併、自動產生秘密，備份與還原一併處理檔案。`studio check` 另外檢查能力模組設定成對與範本秘密，並在有檔案服務時執行它的型別檢查與測試。

### 站內通知、即時推送與公開網站

能力目錄 1.8.0、`aspnet-astro-vue` 1.7.0 起，這三項是可建立的模組，整理自既有專案（報價系統的通知與未讀數、叫號系統與東元監控的 SignalR、官網的公開端點與 SEO 版型）：

- **站內通知 `Modules/Notifications`**：標準資料表 `notifications`（每位收件人一筆、已讀時間、去重鍵）。其他模組注入 `INotificationSender` 發通知，只寫給目前租戶內仍啟用、擁有指定權限且看得到相關資料的人；列表與未讀數再依收件人「目前」的權限過濾一次，失去權限後就看不到。前端有登入列的通知鈴鐺、通知頁與「管理 → 發送通知」，過期通知由背景工作清除（預設 90 天）。
- **即時推送 `Modules/Realtime`**：單一 Hub 掛在 `/api/hubs/app`，沿用同源 `/api` 與路徑前綴，以現有登入 token 驗證（查詢字串的 token 只在 Hub 路徑有效，token 到期時伺服器主動斷線）；群組依登入者與租戶由伺服器決定。前端共用 `useRealtime`（單一連線、自動重連、重新連上後補查）。同時勾選站內通知時，新通知立即推到線上的收件人；沒勾時通知鈴鐺每分鐘查詢一次。web 的 nginx、主機 nginx、子路徑代理與 IIS 範例都已放行 WebSocket。目前只支援單一 API 實例。
- **公開網站 `Modules/PublicSite`**：不需登入的首頁、最新消息、關於我們，使用 `PublicLayout`（title、description、canonical、Open Graph），並建置 `sitemap.xml` 與 `robots.txt`（對外網址由 `PUBLIC_SITE_URL` 決定）；後台、登入頁一律 noindex，登入後進入 `/admin`。給訪客的 API 只能放在 `/api/public/` 底下並標示允許匿名、只提供讀取，測試會列出所有允許匿名的端點。最新消息在「管理 → 最新消息」維護（標準資料表 `news_posts`，可排程發布）。網站是靜態輸出，資料庫內容由瀏覽器讀取，搜尋引擎收錄有限。
- **規範檢查**：`studio check` 另外擋下其他模組直接寫通知表、頁面自己建立 SignalR 連線，以及公開網站的元件載入登入狀態。

### 架構藍圖與驗收

團隊可從同一份範本發布固定版本。專案使用所選版本的骨架、能力規範與可選模組，建立時由 runner 內建的 studio 鎖定來源版本（`.studio/lock.json`），匯出後仍可追溯。

1. 在「專案範本」登記團隊的乾淨骨架。第一次可選擇本專案的 [Astro + React + NestJS 範例](blueprints/astro-nestjs/architecture.blueprint.json) 所在資料夾 `blueprints/astro-nestjs`。範例包含分層的狀態 API、前端呼叫封裝、選配公開說明頁，以及 NestJS 模組與共用 UI 元件兩個功能範本。後端用 .NET 時可改選 [ASP.NET Core 10 + Astro Vue 範例](blueprints/aspnet-astro-vue/architecture.blueprint.json)（`blueprints/aspnet-astro-vue`）：EF Core 搭配 MariaDB、Controller／Service／Repository 分層（以 C# `using` 檢查依賴邊界）、員工 token 登入（所有 API 預設要求登入且 Controller 須明確標記權限、登入鎖定與限流、`npm run users:create-admin` 建立第一個管理員）、存在資料庫的角色權限與個人加權／禁止、四級資料範圍、稽核紀錄、帳號與權限管理畫面、可勾選的多公司與部門樹模組、xUnit 測試，以及 ASP.NET 模組與 Vue 元件兩個功能範本；規範的外部指令會執行 `dotnet build`、`dotnet test`、`dotnet format` 與前端型別檢查（Studio 驗收不執行外部指令，只在開發者本機與 `npm run check` 執行）。只需要其中一層時，可改選純後端 [`blueprints/aspnet-api`](blueprints/aspnet-api/architecture.blueprint.json)（ASP.NET Core 10 Web API）或純前端 [`blueprints/astro-vue`](blueprints/astro-vue/architecture.blueprint.json)（Astro + Vue 3，含登入與管理畫面）。兩者由完整範本產生，修改完整範本後執行 `npm run blueprints:sync` 同步，忘記同步時 `npm test` 會失敗。
2. 儲存範本及能力設定，在「架構藍圖」點「預覽待發布藍圖」。系統會先**試建**一次（見下），通過後確認檔案與模組清單再發布。新增內容時提高宣告中的版本編號，再發布新版本。
3. 從新聊天選該範本及架構版本，輸入專案代號並勾選能力。確認檔案清單後，由 runner 在 Docker 工作區建立 `project/`。同一版本的來源內容與預設選項以發布當下的資料為準。
4. 從聊天右上角開啟「架構藍圖」，執行驗收、預覽並新增功能骨架、升級到藍圖新版，或比較其他已發布版本。
5. 完成業務程式與驗證後用「匯出專案」複製到本機。匯出仍由使用者確認新資料夾。匯出後請在新位置執行 `git init` 與 `node .studio/studio.mjs sync --yes`（需要 Node 24 或更新版本），還原 Git 提交前檢查與 Claude Code 掛鉤。

不支援舊格式（含 `generators`、`rules`、`exceptions`，且沒有 `.studio/conventions.json` 的藍圖），也不提供轉換工具：含舊欄位的草稿會被拒絕；已發布的舊版本不會列出，也不能用於建案或比較，須依下列新格式重新整理並發布為新版本。

#### 藍圖格式

`architecture.blueprint.json` 置於範本根目錄，只有三個欄位；範本只匯入明列且未排除的 UTF-8 文字檔，整批最多 199 個來源檔、640 KiB。常見秘密檔、相依目錄及符號連結不可匯入，發布前請審查來源內容。

| 欄位 | 用途 |
| --- | --- |
| `version` | `X.Y.Z`，發布後同一版本不可覆蓋 |
| `files` | 基礎骨架的相對路徑，必須含 `.studio/conventions.json`（其 `version` 須等於藍圖版本）。內容中的 `{{projectName}}` 會換成專案代號（kebab-case），`{{projectName.pascal}}` 換成 PascalCase（例如 `restaurant-pos` → `RestaurantPos`，供 C# 命名空間使用） |
| `modules` | 以能力代號為鍵，每項填 `version` 與 `files`。選中能力才加入檔案。模組應帶齊自身契約、測試與設定，且檔案路徑不得彼此重複 |

規範與功能範本放在範本自己的 `.studio/` 資料夾，隨 `files` 一起發布：

- `.studio/conventions.json`：分層（`layers`）、禁止的匯入關係（`boundaries`）、必要資料夾與檔案（`required`）、命名、檔頭與行內容規則（`naming`、`headers`、`content`）、需與鎖定版一致的檔案（`fixed`），以及 `adapters` 設定的檢查：重複 UI 的 `tsx-duplicate-ui`（React 的 `.tsx`，需要 `typescript`）與 `vue-duplicate-ui`（Vue 單檔元件的 `<template>`，內建解析，不需要任何套件）、`block-comments`（`/* … */` 區塊註解內不可出現 `*/` 樣式）、`ddl`（migration 與 `.sql` 的建表與加欄位都要有註解）、`file-length`（單檔超過 `maxLines` 行，預設 1000，只提出警告）。
- `.studio/recipes/<id>/`：功能範本。`recipe.json` 宣告參數、要新增的檔案（`*.tpl`）與要插入既有檔案標記處的程式碼，支援 `{{name.kebab}}`、`{{name.pascal}}` 等名稱變體，拒絕覆寫既有檔案。

#### 試建、建案與驗收流程

- **發布前試建**：預覽與發布時 runner 都會在系統暫存資料夾以完整建案流程建一次，預覽另會列出功能範本；任何一步失敗（含範本錯誤）都會擋下發布，並回報失敗步驟與 studio 輸出，暫存資料夾一律刪除。
- **建案**：所選能力的開發準則會先寫進 `conventions.json` 的 `guidelines`，再由 `studio sync` 同步到 `AGENTS.md`。runner 在 session 資料夾內的暫存資料夾依序執行：寫入檔案（不覆蓋）、複製 studio.mjs 到 `.studio/studio.mjs`、`git init`、`studio lock`、`studio sync`、`studio check`（不跑建置與測試指令，結束碼須為 0），全部成功才改名為 `project/`；失敗不留下半成品。`.studio/lock.json`、`.studio/studio.mjs`、`.studio/hooks` 與 `.git` 由 runner 產生，藍圖不可提供。
- **驗收**：執行專案內的 `studio check`，報告顯示未通過的規則與未執行的建置、測試與部署驗收。專案內的 `.studio/studio.mjs` 供 Codex 與開發者在專案中直接使用（例如 `node .studio/studio.mjs check`），工作室的驗收則一律使用映像內的版本，不採用專案內被修改過的副本。
- **功能骨架**：`studio new --list` 列出範本；先預覽將新增的檔案、插入與衝突，確認後以預覽指紋寫入，內容與預覽不一致或有衝突就不寫入，寫入後再做規範檢查。
- **版本比較**：比較專案原版與其他已發布版本的檔案差異，標記專案內已修改的檔案，並提示規範（`conventions.json` 或功能範本）是否變動，供手動合併。需要套用新版規範與功能範本時，請改用「升級到藍圖新版」。

#### 升級到藍圖新版

專案建立後，藍圖可能發布新版（規則調整、新的功能範本、新版 studio）。`studio upgrade` 只更新專案的**規範層**，不會修改業務程式。

- **指令**：`node <新版>/studio.mjs upgrade --from <範本資料夾> [--yes] [--json] [--allow-downgrade] [--check] [--expect-source <sha256>]`。必須用**新版**的 `studio.mjs` 執行，它會成為專案的 `.studio/studio.mjs`；預設只列出變更清單，加 `--yes` 才寫入；結束碼 0 成功、1 已寫入但寫入後的檢查有未通過項目、2 拒絕或錯誤。加 `--check` 只檢查有沒有待升級的變更、完全不寫入（不能與 `--yes` 同用）：結束碼 0 已是最新、1 有待升級的變更、2 拒絕或錯誤，可放進排程或 CI 當作「專案是否落後藍圖」的檢查。來源是含 `.studio/` 的資料夾（範本資料夾或解開的發布版本）。`--expect-source` 是來源內容（規範原文與全部功能範本，逐位元組）的 sha256：studio 把來源讀進記憶體後先核對雜湊，不同就拒絕且不寫入。Studio 的 runner 每次執行都帶它，所以預覽之後、套用之前來源資料夾被改動也無法被寫進專案。
- **更新與保留**：

| 項目 | 處理 |
| --- | --- |
| `.studio/studio.mjs` | 換成執行中的這份 |
| `.studio/recipes/**` | 整個換成來源的（新增、修改、移除都會列出） |
| `conventions.json` 的規則欄位（`layers`、`boundaries`、`naming`、`headers`、`content`、`required`、`fixed`、`adapters`、`commands`、`sync`、`version` 等） | 換成來源的 |
| `exceptions`、`ignore` | 一律保留專案的 |
| `variables` | 保留專案的，並補上來源新增的鍵 |
| `guidelines`（開發準則） | 來源非空才取代，否則保留專案的 |
| AGENTS.md／CLAUDE.md 管理區塊、hooks、`.claude/settings.json` | 升級後重新產生 |
| `.studio/lock.json` | 重新鎖定；仍是固定檔的沿用舊雜湊，新增的固定檔以專案目前內容鎖定 |
| 業務程式與其他檔案 | 不動 |

- **拒絕條件**：專案的 `.studio/` 與鎖定不一致（未經核准的修改）、來源版本不高於目前版本（相同版本只有在規則與範本都沒變時才允許，讓重跑與資料庫更新失敗後的重試保持冪等）、規範名稱不同、來源不合法（驗證失敗、符號連結、超過大小或數量限制），以及任何要寫入的路徑不在 `.studio/` 或 AI 規則同步目標內。拒絕時完全不寫入；寫入失敗會整批還原。
- **得知有新版**：發布新版後，側邊欄中藍圖版本落後的專案會顯示「新版」標記（滑過可看新舊版本）；範本管理頁的「架構藍圖」會列出該範本建立的落後專案並可直接開啟，發布成功時也會提示有幾個專案可以升級。範本管理頁的「預覽全部」會依序預覽每個落後專案的升級（一次一個，只預覽、不寫入），在清單上顯示各專案將變更幾個檔案、規則變更與需手動處理的項目，或無法升級的原因。這些提示只比較版本編號，不會自動升級；升級仍要逐一預覽、確認與驗收。專案匯出後與 Studio 沒有連線，不會有提示，需自行拿新版範本資料夾以 `studio upgrade --from` 預覽。
- **Studio**：專案對話框的「升級到藍圖新版」可選擇比目前新的已發布版本 → 預覽變更清單（含保留的專案設定與需手動處理的同步項目）→ 確認。只能升級、不能降版；`studio.mjs` 更新為 runner 映像內的版本；成功後聊天的藍圖版本隨之更新。若寫入成功但資料庫更新失敗，重新整理後再升級一次即可，不會重複寫入。寫入後的報告與預覽不一致時，結果仍會顯示並附上錯誤（專案已寫入，聊天的藍圖版本照常更新），請執行架構驗收確認。
- **限制**：不遷移或合併業務程式；除保留欄位外不做三方合併；固定檔的內容不隨新版更新；一次跨多個版本時直接套用目標版本；來源與專案若有只差大小寫的路徑（例如移除 `Foo.json` 又新增 `foo.json`）會保守地拒絕。建議升級前先 commit，升級後用 `git diff` 審查 `.studio/` 與 AI 規則文件的變更。

#### STUDIO_BIN 與 STUDIO_TRUSTED_TYPESCRIPT_DIR

runner 在容器內（沙盒外）執行 studio，而專案資料夾是 Codex 可隨意修改的**不可信內容**。因此 runner 只執行映像內的 studio.mjs，不執行專案內的 `.studio/studio.mjs` 或 `node_modules`，並以最小環境變數執行（不含 `RUNNER_SECRET`、Codex 憑證與 `NODE_PATH`，`HOME` 與 git 設定也由 runner 覆寫）。

- `STUDIO_BIN`：映像內 studio.mjs 的位置。Docker 映像固定為 `/app/studio/studio.mjs`；本機開發須自行指向建置產物（見上方「套件與開發」）。
- `STUDIO_TRUSTED_TYPESCRIPT_DIR`：重複 UI 檢查需要 `typescript`，只從這個受信任資料夾載入，完全不查專案內的 `node_modules`。此資料夾必須在任何專案資料夾之外；Docker 映像為 `/app`（使用根 `devDependencies` 的 `typescript`）。未設定時 runner 以啟動目錄代替。
- Docker 的 runner 為唯讀根檔案系統：暫存資料夾位於 `/tmp`（tmpfs），專案位於 `workspaces` volume，與既有 `compose.yaml` 相容，無須額外設定。

#### 已知限制與安全邊界

- `.studio/lock.json` 位於 Codex 可寫入的專案內，只能偵測**意外或未經核准**的修改：改了規範、功能範本或固定檔案卻沒重新鎖定，驗收會報告 `lock`。但它擋不住刻意的代理：Codex 修改 `.studio/` 後自行執行 `node .studio/studio.mjs lock`，鎖定檔就會跟著更新，驗收隨即通過。維護者在合法調整規範後本來就需要重新鎖定，所以工作室不以「與已發布藍圖比對」作為驗收。
- `AGENTS.md` 的「不可修改 `.studio/`」只是給 Codex 的指示，沒有技術強制力。
- 提交前檢查或 Claude Code 結束時出現「規範鎖定或 AI 規則同步問題需由負責人處理」時，訊息刻意不寫指令，避免 AI 照著執行。負責人（人，不是 Codex）先審查 `.studio/` 的變更；確認無誤後在專案資料夾自行執行 `node .studio/studio.mjs lock`（規範鎖定）或 `node .studio/studio.mjs sync --yes`（AI 規則文件）。
- 這是完整性的限制，不是執行環境的逃逸：工作室只執行映像內的 `studio.mjs`，以最小環境變數執行，不執行專案資料夾內的任何程式（含專案內的 `.studio/studio.mjs` 與 `node_modules`）。
- 建議做法：把 `.studio/` 的變更列為程式碼審查的必看項目，或把匯出專案的 `.studio/` 與已發布的藍圖版本比對。聊天的「比較藍圖版本」只會標示「兩版之間內容有差異、且專案內已被修改」的檔案，不比對兩版相同的檔案，也不比對 `.studio/lock.json` 與 `.studio/studio.mjs`；因此它只能輔助，不能取代對 `.studio/` 變更的人工審查。
- 升級（`studio upgrade`）會以來源取代規則與功能範本，專案原有的例外、忽略路徑與變數則保留，這些保留項目仍需人工審查：保留的例外可能是 Codex 自行 `lock` 後加入的，請在預覽時逐筆確認。Studio 的升級只接受 runner 自行建立的暫存資料夾作為來源，而且只能升級到較新的版本，不接受降版。

#### 自動檢查範圍

新的檢查改由 studio 以規則與文字比對執行，比舊版靜態驗收窄，下列項目請以人工審查與 `AGENTS.md` 補足：

- 匯出宣告、interface 欄位、`useState` 的 JSDoc，以及多參數函式改用具名物件參數，**不再由機器檢查**；它們仍寫在開發規範中，需靠審查確認。
- `any` 只比對每行是否出現 `: any` 文字：`as any`、`Array<any>`、`Promise<any[]>`、泛型預設值等寫法不會被抓到；註解或字串裡的 `: any` 反而會被誤判。（`x: any[]` 會被抓到。）
- `required.files` 只檢查 `conventions.json` 列出的檔案存在，比舊版「manifest 所有檔案都必須存在」窄。
- 重複 UI 由 `tsx-duplicate-ui`（`.tsx`）與 `vue-duplicate-ui`（`.vue` 的 `<template>`）檢查，只看結構重複，門檻由 `minRepeats` 設定；規範沒有設定的那一種不會出現在驗收結果中。Vue 檢查不展開 `v-for`、`v-if` 與元件內容，`.astro` 檔不檢查。
- C# 的依賴邊界依 `using` 判斷命名空間：以完整命名空間直接書寫型別（不寫 `using`）不會被抓到。
- `ddl` 讀取 EF Core migration 的 `CreateTable`／`AddColumn`／`AlterColumn` 與 `.sql` 檔的 `CREATE TABLE`／`ALTER TABLE`，檢查表與欄位都有註解、名稱為 snake_case、新建的表有 `created_at` 與 `updated_at`、`_at`／`_until` 時間欄位為 `DATETIME(6)`，且不使用 `is_deleted`；以其他方式（例如程式組字串）執行的 DDL 不會被抓到。ASP.NET 藍圖另由 `DataModelConventionTests` 在 `dotnet test` 檢查實際模型。
- `block-comments` 只看 `.ts`、`.tsx`、`.vue` 的 `/* … */` 內是否出現會提早結束註解的樣式（例如 `**/*.ts`）；字串內的 `/*` 可能誤判，請改用 `//` 註解。
- `file-length` 是**警告**：不會讓驗收失敗或擋下提交，報告與網頁會以警告分開顯示。

已發布藍圖保存在 API 的 `DATA_DIR/blueprints`，Docker 部署由 `api_data` volume 持久保存。備份時請一起保存 API volume 與資料庫。更新版本前需重建服務並重新啟動主機檔案服務，藍圖來源由主機檔案服務提供。
