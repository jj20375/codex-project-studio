# 在主機上的共用資料庫（MariaDB、PostgreSQL 或 SQL Server，依 DB_ENGINE）建立本專案的資料庫與帳號，可重複執行（Windows 主機用；macOS／Linux 用 ensure-shared-db.sh）。本檔為藍圖固定檔。
#
# 資料庫與帳號名稱來自 deploy/deploy.conf（DB_NAME、DB_USER），帳號只授權本專案的資料庫；
# 每次執行都把帳號密碼重設為 deploy/.env 的 DB_PASSWORD。管理者密碼（DB_ROOT_PASSWORD）只在這裡與備份／還原使用，不交給應用容器。
#
#   .\deploy\ensure-shared-db.ps1                共用資料庫必須已在執行
#   .\deploy\ensure-shared-db.ps1 -StartServer   主機上還沒有時，用 deploy/shared-db/ 的 compose 檔啟動一個
param([switch]$StartServer)
. (Join-Path $PSScriptRoot 'compose-lib.ps1')

if (-not (Test-Path -LiteralPath $script:EnvPath)) { Fail '找不到 deploy/.env，請先執行 .\deploy\deploy.ps1 -Environment <環境>。' }
if (-not (Test-UsesDb)) { Info "這個專案不使用資料庫（DB_ENGINE=$(Get-DbEngine)），略過。"; exit 0 }
$engine = Get-DbEngine
$label = Get-DbLabel
$container = Get-DbContainer
$network = Get-DbNetwork
$dbName = Conf 'DB_NAME'
$dbUser = Conf 'DB_USER'
$dbPassword = EnvV 'DB_PASSWORD'
if (-not $dbPassword) { Fail 'deploy/.env 缺少 DB_PASSWORD。' }
if (-not (EnvV 'DB_ROOT_PASSWORD')) { Fail "deploy/.env 缺少 DB_ROOT_PASSWORD（共用 $label 的管理者密碼）。" }
if ($dbName -cnotmatch '^[a-z][a-z0-9_]*$' -or $dbUser -cnotmatch '^[a-z][a-z0-9_]*$') { Fail 'deploy.conf 的 DB_NAME、DB_USER 須為 snake_case。' }

if (-not (Test-DbRunning)) {
  if (-not $StartServer) { Fail "找不到執行中的共用 $label container：$container。主機上還沒有共用資料庫時，加 -StartSharedDb（deploy.ps1）或 -StartServer（本腳本）建立一個。" }
  $dataRoot = EnvV 'DATA_ROOT'
  if (-not $dataRoot) { Fail "啟動共用 $label 需要在 deploy/.env 設定 DATA_ROOT（資料庫檔案存放的主機資料夾）。" }
  # MariaDB 沿用原本的 compose.yaml 與資料夾名稱；其他資料庫各有自己的 compose 檔（隨資料庫模組加入）。
  $composeFile = Join-Path $PSScriptRoot 'shared-db/compose.yaml'; $dataDir = Join-Path $dataRoot 'shared-mariadb'
  if ($engine -ne 'mariadb') { $composeFile = Join-Path $PSScriptRoot "shared-db/compose.$engine.yaml"; $dataDir = Join-Path $dataRoot "shared-$engine" }
  if (-not (Test-Path -LiteralPath $composeFile)) { Fail "找不到 $composeFile，無法啟動共用 $label。" }
  New-Item -ItemType Directory -Force -Path $dataDir | Out-Null
  Info "啟動共用 $label（container $container，network $network）…"
  $env:SHARED_DB_CONTAINER = $container; $env:SHARED_DB_NETWORK = $network; $env:SHARED_DB_DATA = $dataDir
  $env:MARIADB_ROOT_PASSWORD = EnvV 'DB_ROOT_PASSWORD'; $env:SHARED_DB_ROOT_PASSWORD = EnvV 'DB_ROOT_PASSWORD'; $env:SHARED_DB_PORT = EnvV 'SHARED_DB_PORT'
  try {
    $code = Invoke-Native 'docker' @('compose', '-f', $composeFile, '-p', $container, 'up', '-d')
  } finally { Remove-Item Env:MARIADB_ROOT_PASSWORD, Env:SHARED_DB_ROOT_PASSWORD -ErrorAction SilentlyContinue }
  if ($code -ne 0) { Fail "共用 $label 啟動失敗。" }
}
if ((Invoke-Quiet 'docker' @('network', 'inspect', $network)).Code -ne 0) { Fail "找不到 network「$network」。請確認 SHARED_DB_NETWORK 與共用 $label 所在的 network 相同。" }

Info "等待共用 $label 可連線…"
$ready = $false
# SQL Server 第一次啟動要初始化系統資料庫，等待時間較長。
for ($i = 0; $i -lt 60; $i++) {
  if ((Invoke-DbQuery 'SELECT 1;').Code -eq 0) { $ready = $true; break }
  Start-Sleep -Seconds 3
}
if (-not $ready) { Fail "無法以管理者帳號連線共用 $label（$container），請確認 DB_ROOT_PASSWORD。" }

Info "建立 $dbName 與 $dbUser（可重複執行）…"
if ((Invoke-DbEnsureProject $dbName $dbUser $dbPassword) -ne 0) { Fail "在共用 $label 建立 $dbName 或 $dbUser 失敗，請看上面的訊息。" }
Info '完成。'
exit 0
