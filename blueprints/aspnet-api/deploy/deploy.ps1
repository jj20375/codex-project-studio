# 一支指令部署到任何環境（Windows 主機用；macOS／Linux 用同名的 deploy.sh，流程相同）。本檔為藍圖固定檔。
# 環境差異全部放在 deploy/.env.<環境>，專案差異放在 deploy/deploy.conf，腳本本身不分環境。
#
#   .\deploy\deploy.ps1 -Environment development
#   .\deploy\deploy.ps1 -Environment demo -Offline
#
# 參數（對應 deploy.sh 的選項）：
#   -Build / -Offline       覆寫 .env 的 DEPLOY_MODE
#   -ImageTar <路徑>        指定映像 tar.gz；預設取 deploy\dist\ 最新的 <專案代號>-images-*.tar.gz
#   -SkipImageLoad          映像已載入過，跳過 docker load
#   -ImageTag <標籤>        這次部署使用的映像標籤（回退時指定上一版）
#   -Migrate                啟動前套用資料庫 migration
#   -Bootstrap              全新資料庫：套用 migration 並建立第一個管理員
#   -RestoreBackup          啟動前先還原 backups\ 下最新一組備份
#   -StartSharedDb          主機上還沒有共用資料庫時建立一個
param(
  [ValidateSet('', 'development', 'demo', 'production')][string]$Environment = '',
  [switch]$Build,
  [switch]$Offline,
  [string]$ImageTar = '',
  [switch]$SkipImageLoad,
  [string]$ImageTag = '',
  [switch]$Migrate,
  [switch]$Bootstrap,
  [switch]$RestoreBackup,
  [switch]$StartSharedDb
)
. (Join-Path $PSScriptRoot 'compose-lib.ps1')

if ($Bootstrap) { $Migrate = $true }
Assert-Docker
if (-not (Test-Path -LiteralPath $script:ConfPath)) { Fail '找不到 deploy/deploy.conf。' }
$project = Conf 'PROJECT'

# ── 選定環境設定檔 ───────────────────────────────────────────
if ($Environment) {
  $profilePath = Join-Path $script:RepoRoot "deploy/.env.$Environment"
  if (-not (Test-Path -LiteralPath $profilePath)) {
    if (-not (Test-Path -LiteralPath "$profilePath.example")) { Fail "找不到 deploy/.env.$Environment.example。" }
    # 本專案自己的密碼與金鑰直接產生隨機值；共用資料庫的管理者密碼必須與主機上既有的一致，留給人填。
    $lines = foreach ($line in [System.IO.File]::ReadAllLines("$profilePath.example")) {
      if ($line -match '^([A-Z0-9_]+)=change-me' -and $Matches[1] -ne 'DB_ROOT_PASSWORD' -and $Matches[1] -match '(PASSWORD|SECRET|_KEY)$') { "$($Matches[1])=$(New-RandomSecret)" } else { $line }
    }
    Write-TextFile $profilePath $lines
    [void](Merge-ModuleEnv $profilePath)
    Write-Host "[OK] 已建立 deploy/.env.$Environment，本專案的密碼與金鑰已自動產生隨機值。"
    if (Test-UsesDb) { Write-Host "[中止] 請確認 DB_ROOT_PASSWORD（共用 $(Get-DbLabel) 的管理者密碼）、WEB_PORT 與其他設定，再重新執行同一個指令。" }
    else { Write-Host '[中止] 請確認 WEB_PORT 與其他設定，再重新執行同一個指令。' }
    exit 1
  }
  # 勾選能力後才加入的模組設定（例如升級後多了檔案服務）補進既有的環境設定檔
  $addedKeys = @(Merge-ModuleEnv $profilePath)
  if ($addedKeys.Count -gt 0) { Info "已在 deploy/.env.$Environment 補上模組需要的設定：$($addedKeys -join ' ')" }
  # 每次部署都會覆寫 deploy/.env；檔頭註明來源，避免有人直接改 deploy/.env 後被下次部署蓋掉。
  $content = @("# 由 deploy/deploy.ps1 從 deploy/.env.$Environment 複製產生；要改設定請改 deploy/.env.$Environment。", "DEPLOY_ENVIRONMENT=$Environment") + [System.IO.File]::ReadAllLines($profilePath)
  Write-TextFile $script:EnvPath $content
  Info "部署環境：$Environment"
} elseif (Test-Path -LiteralPath $script:EnvPath) {
  $Environment = EnvV 'DEPLOY_ENVIRONMENT'
  Info "未指定 -Environment，沿用現有 deploy/.env（$Environment）。"
} else {
  Fail '請指定 -Environment development|demo|production。'
}
if ($ImageTag) { Write-TextFile $script:EnvPath (@([System.IO.File]::ReadAllLines($script:EnvPath)) + "IMAGE_TAG=$ImageTag") }

# ── 檢查設定 ─────────────────────────────────────────────────
$placeholders = @([System.IO.File]::ReadAllLines($script:EnvPath) | Where-Object { $_ -notmatch '^\s*#' -and $_ -match 'change-me' } | ForEach-Object { ($_ -split '=', 2)[0] })
if ($placeholders.Count -gt 0) {
  Warn "這些設定還是範本預設值（change-me）：$($placeholders -join '、')"
  if ($Environment -ne 'development') { Fail "$Environment 環境不可使用範本預設值，請修改 deploy/.env.$Environment 後重新執行。" }
}
if (Test-UsesDb) {
  foreach ($key in @('DB_PASSWORD', 'DB_ROOT_PASSWORD')) {
    if (-not (EnvV $key)) { Fail "deploy/.env.$Environment 缺少 $key。" }
  }
  foreach ($key in @('DB_PASSWORD', 'DB_ROOT_PASSWORD')) {
    if ((EnvV $key) -match '[;$''"\\`]') { Fail "$key 不可包含分號、錢字號、引號、反斜線或反引號（建議用隨機十六進位字串）。" }
  }
  # SQL Server 的 sa 密碼須符合複雜度原則，否則容器啟動失敗或無法登入；開發機也不能用範本值。
  if ((Get-DbEngine) -eq 'sqlserver') {
    $rootPassword = EnvV 'DB_ROOT_PASSWORD'
    $classes = @('[A-Z]', '[a-z]', '[0-9]', '[^A-Za-z0-9]' | Where-Object { $rootPassword -cmatch $_ }).Count
    if ($rootPassword.Length -lt 8 -or $classes -lt 3) { Fail 'DB_ROOT_PASSWORD（SQL Server 的 sa 密碼）須至少 8 字，且包含大寫、小寫、數字、符號其中三種。' }
  }
}
$trustedProxy = EnvV 'TRUSTED_PROXY_CIDR'
if ($trustedProxy -and $trustedProxy -notmatch '^\d{1,3}(\.\d{1,3}){3}(/\d{1,2})?$') { Fail "TRUSTED_PROXY_CIDR 只能填一個 IPv4 位址或 CIDR，目前是：$trustedProxy" }
$webBind = EnvV 'WEB_BIND'; if (-not $webBind) { $webBind = '127.0.0.1' }
if ($trustedProxy -and $trustedProxy -ne '127.0.0.1/32' -and $webBind -ne '127.0.0.1') {
  Warn "TRUSTED_PROXY_CIDR=$trustedProxy 但 WEB_BIND=$webBind：能直接連到這個 port 的人可以偽造 X-Forwarded-For；請只填前置代理那一台的 IP（/32）。"
}
$appBasePath = EnvV 'OUTER_BASE_PATH'
if ($appBasePath -and $appBasePath -cnotmatch '^(/[a-z0-9_-]+)+$') { Fail "OUTER_BASE_PATH 必須留空，或是以 / 開頭、由小寫英數、連字號或底線組成、不含結尾斜線的路徑（例如 /$project），目前是：$appBasePath" }
if (-not (EnvV 'WEB_PORT')) { Fail "deploy/.env.$Environment 缺少 WEB_PORT（這個專案對外的 port，同一台主機上每個專案要不同）。" }

$deployMode = EnvV 'DEPLOY_MODE'
if ($Build) { $deployMode = 'build' } elseif ($Offline) { $deployMode = 'offline' }
if (-not $deployMode) { $deployMode = 'build' }
if ($deployMode -ne 'build' -and $deployMode -ne 'offline') { Fail "DEPLOY_MODE 只接受 build 或 offline，目前是：$deployMode" }
$tag = Get-ImageTag
Info "映像來源：$deployMode；標籤：$tag"

# ── 準備映像 ─────────────────────────────────────────────────
if ($deployMode -eq 'offline') {
  if (-not $SkipImageLoad) {
    if (-not $ImageTar) {
      $latest = Get-ChildItem -Path (Join-Path $script:RepoRoot 'deploy/dist') -Filter "$project-images-*.tar.gz" -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
      if (-not $latest) { Fail "deploy\dist\ 沒有 $project-images-*.tar.gz。請在開發機執行 export-images 後把檔案放進來。" }
      $ImageTar = $latest.FullName
    }
    if (-not (Test-Path -LiteralPath $ImageTar)) { Fail "找不到映像檔：$ImageTar" }
    Info "載入映像：$ImageTar（需要一點時間）…"
    if ((Invoke-Native 'docker' @('load', '-i', $ImageTar)) -ne 0) { Fail '載入映像失敗。' }
  }
} else {
  if (-not (Build-Images $tag $appBasePath '' (EnvV 'PUBLIC_SITE_URL'))) { Fail '映像建置失敗，請看上面的建置輸出。' }
  foreach ($image in Get-BaseImages) {
    if ((Invoke-Quiet 'docker' @('image', 'inspect', $image)).Code -ne 0) { [void](Invoke-Native 'docker' @('pull', $image)) }
  }
}

# 前端的對外路徑前綴在建置時寫進靜態檔，映像標籤記錄當時的值；與 .env 不同時整個網站的連結都會錯。
$imageError = $false
foreach ($image in Get-AppImages) {
  $name = "$($image.Name):$tag"
  $labels = Invoke-Quiet 'docker' @('image', 'inspect', '--format', '{{json .Config.Labels}}', $name)
  if ($labels.Code -ne 0) { Write-Host "  [X] 缺少映像：$name" -ForegroundColor Red; $imageError = $true; continue }
  if ($labels.Output -match '"app\.base-path":"([^"]*)"' -and $Matches[1] -ne $appBasePath) {
    Write-Host "  [X] $name 以路徑前綴「$($Matches[1])」建置，但 OUTER_BASE_PATH 是「$appBasePath」" -ForegroundColor Red; $imageError = $true; continue
  }
  Write-Host "  [OK] $name"
}
foreach ($image in Get-BaseImages) {
  if ((Invoke-Quiet 'docker' @('image', 'inspect', $image)).Code -ne 0) { Write-Host "  [X] 缺少映像：$image（備份與還原需要）" -ForegroundColor Red; $imageError = $true }
}
if ($imageError) { Fail '映像不齊全或前綴不符。離線部署請在開發機以同一個環境重新執行 export-images。' }

# ── 共用資料庫 ───────────────────────────────────────────────
$dbIsNew = $false
if (Test-UsesDb) {
  $ensureArgs = @{}
  if ($StartSharedDb) { $ensureArgs.StartServer = $true }
  & (Join-Path $PSScriptRoot 'ensure-shared-db.ps1') @ensureArgs
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

  if ($RestoreBackup) {
    & (Join-Path $PSScriptRoot 'restore.ps1') -Yes -NoRestart
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  }

  $dbName = Conf 'DB_NAME'
  $migrationsDir = Conf 'MIGRATIONS_DIR'
  $historyTable = Conf 'MIGRATIONS_TABLE'; if (-not $historyTable) { $historyTable = '__EFMigrationsHistory' }
  $hasHistory = Get-DbTableExists $dbName $historyTable
  if ($migrationsDir -and $hasHistory -eq '0') {
    $dbIsNew = $true
    Info "$dbName 是全新資料庫。"
    if (-not $Bootstrap -and -not $RestoreBackup) { Fail '全新資料庫需要建立資料表與第一個管理員：請加 -Bootstrap 重新執行（要沿用其他機器的資料則改用 -RestoreBackup）。' }
  } elseif ($migrationsDir) {
    $latestFile = Get-ChildItem -Path (Join-Path $script:RepoRoot $migrationsDir) -Filter '*.cs' -ErrorAction SilentlyContinue |
      Where-Object { $_.Name -match '^\d{14}_.+\.cs$' -and $_.Name -notlike '*.Designer.cs' } | Sort-Object Name | Select-Object -Last 1
    $latestCode = ''
    if ($latestFile) { $latestCode = $latestFile.BaseName }
    $latestDb = Get-DbLatestMigration $dbName $historyTable
    Info "資料庫 schema：$latestDb；程式：$latestCode"
    if ([string]::CompareOrdinal($latestDb, $latestCode) -lt 0 -and -not $Migrate) { Fail '資料庫 schema 落後於這個版本的程式。請先執行 backup.ps1，再加 -Migrate 重新執行。' }
    if ([string]::CompareOrdinal($latestDb, $latestCode) -gt 0) { Warn '資料庫 schema 比程式新（可能部署了舊版），舊版程式可能無法正常運作。' }
  }
}
if ($Bootstrap -and (Conf 'ADMIN_COMMAND') -and (-not (EnvV 'BOOTSTRAP_ADMIN_EMAIL') -or -not (EnvV 'BOOTSTRAP_ADMIN_PASSWORD'))) {
  Fail "-Bootstrap 需要在 deploy/.env.$Environment 設定 BOOTSTRAP_ADMIN_EMAIL 與 BOOTSTRAP_ADMIN_PASSWORD，否則沒有帳號能登入。"
}

# ── 一次性指令：migration 與第一個管理員 ──────────────────────
$appService = Conf 'APP_SERVICE'
if ($Migrate) {
  if (-not (Conf 'MIGRATE_COMMAND')) { Warn '這個專案沒有設定 MIGRATE_COMMAND，略過 -Migrate。' }
  else {
    Info '套用資料庫 migration…'
    if ((Invoke-Dc (@('run', '--rm', '--no-deps', '-T', $appService) + ((Conf 'MIGRATE_COMMAND') -split '\s+'))) -ne 0) { Fail 'migration 失敗，請看上面的輸出。' }
  }
}
if ($Bootstrap -and (Conf 'ADMIN_COMMAND')) {
  Info "建立第一個管理員 $(EnvV 'BOOTSTRAP_ADMIN_EMAIL')…"
  $code = Invoke-Dc (@('run', '--rm', '--no-deps', '-T', $appService) + ((Conf 'ADMIN_COMMAND') -split '\s+') + @(EnvV 'BOOTSTRAP_ADMIN_EMAIL')) (EnvV 'BOOTSTRAP_ADMIN_PASSWORD')
  if ($code -ne 0) { Warn '沒有建立管理員（帳號已存在或密碼不符規則），請看上面的訊息。' }
}

# ── 啟動 ─────────────────────────────────────────────────────
Info '啟動服務…'
if ((Invoke-Dc @('up', '-d', '--no-build', '--remove-orphans')) -ne 0) { Fail '啟動失敗，請看上面的輸出。' }
Info '等待服務就緒…'
if (-not (Wait-Healthy 150)) { Fail '服務在預期時間內沒有就緒。請查看：.\deploy\dc.ps1 ps 與 .\deploy\dc.ps1 logs --tail=100' }

$webPort = EnvV 'WEB_PORT'
Write-Host ''
Write-Host "==== 部署完成（$Environment／$deployMode／$tag）====" -ForegroundColor Green
if ($appBasePath) {
  Write-Host "對外網址：https://<前置代理的網域>$appBasePath/（前置代理剝除前綴後轉到 ${webBind}:$webPort）"
} else {
  Write-Host "網址：http://${webBind}:$webPort/"
}
Write-Host "維運指令：.\deploy\dc.ps1 ps | logs -f $appService | restart"
if ($Bootstrap -and $dbIsNew) { Write-Host "管理員已建立：登入後請立即修改密碼，並把 deploy/.env.$Environment 的 BOOTSTRAP_ADMIN_PASSWORD 清空。" }
if ($RestoreBackup) { Write-Host '已還原備份：簽章金鑰與來源環境不同時，所有人需要重新登入。' }
exit 0
