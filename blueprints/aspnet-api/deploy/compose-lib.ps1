# deploy/*.ps1 的共用函式庫，由其他腳本以 . "$PSScriptRoot\compose-lib.ps1" 載入，不直接執行。本檔為藍圖固定檔。
# 與 compose-lib.sh 對應：所有腳本都透過 Invoke-Dc 呼叫 docker compose，一律帶上 deploy/compose.yaml、deploy/deploy.conf 與 deploy/.env。
# 勾選的能力把自己的部署設定放在 deploy/modules/（.conf、.compose.yaml、.env.example），用法與 compose-lib.sh 的說明相同。
# 相容 Windows PowerShell 5.1 與 PowerShell 7；檔案以 UTF-8 BOM 儲存，5.1 才不會把中文當成系統編碼。

$ErrorActionPreference = 'Stop'
# 以管線傳給外部程式（例如 docker run -i）的文字用 UTF-8；5.1 預設是 ASCII，中文與符號會變成問號。
$OutputEncoding = New-Object System.Text.UTF8Encoding $false
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false } catch { }

$script:RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$script:ConfPath = Join-Path $script:RepoRoot 'deploy/deploy.conf'
$script:EnvPath = Join-Path $script:RepoRoot 'deploy/.env'
$script:ModulesDir = Join-Path $script:RepoRoot 'deploy/modules'

function Fail([string]$Message) { Write-Host "[錯誤] $Message" -ForegroundColor Red; exit 1 }
function Info([string]$Message) { Write-Host "[INFO] $Message" }
function Warn([string]$Message) { Write-Host "[警告] $Message" -ForegroundColor Yellow }

# 讀取 .env 格式檔案裡某個 key 的值：取最後一次出現、允許值內含 = 號、去掉成對的引號；檔案不存在或沒有這個 key 時回傳空字串。
function Get-EnvValue([string]$Key, [string]$File) {
  if (-not (Test-Path -LiteralPath $File)) { return '' }
  $value = ''
  foreach ($line in [System.IO.File]::ReadAllLines($File)) {
    if ($line -match "^\s*$([regex]::Escape($Key))=(.*)$") { $value = $Matches[1].Trim() }
  }
  if ($value -match '^"(.*)"$' -or $value -match "^'(.*)'$") { $value = $Matches[1] }
  return $value
}
function Conf([string]$Key) { return Get-EnvValue $Key $script:ConfPath }
function EnvV([string]$Key) { return Get-EnvValue $Key $script:EnvPath }

# 模組設定檔，依檔名排序回傳完整路徑。
function Get-ModuleFiles([string]$Suffix) {
  if (-not (Test-Path -LiteralPath $script:ModulesDir)) { return @() }
  return @(Get-ChildItem -LiteralPath $script:ModulesDir -File | Where-Object { $_.Name.EndsWith($Suffix) } | Sort-Object Name | ForEach-Object { $_.FullName })
}
# 清單型設定：deploy.conf 的值加上各模組 .conf 的值。
function Get-ConfList([string]$Key) {
  $values = @((Conf $Key) -split '\s+')
  foreach ($file in Get-ModuleFiles '.conf') { $values += @((Get-EnvValue $Key $file) -split '\s+') }
  return @($values | Where-Object { $_ })
}

# 以 UTF-8（無 BOM）、LF 換行寫入文字檔；docker compose 讀到 BOM 會把第一個設定名稱當成不同的 key。
function Write-TextFile([string]$Path, [string[]]$Lines) {
  [System.IO.File]::WriteAllText($Path, (($Lines -join "`n") + "`n"), (New-Object System.Text.UTF8Encoding $false))
}

# 產生 48 個十六進位字元的隨機字串，可直接當密碼或金鑰。
function New-RandomSecret {
  $bytes = New-Object byte[] 24
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  return (($bytes | ForEach-Object { $_.ToString('x2') }) -join '')
}

# 把各模組 .env.example 裡、環境設定檔還沒有的 key 補進去；本專案自己的密碼與金鑰直接產生隨機值。回傳補上的 key。
function Merge-ModuleEnv([string]$ProfilePath) {
  $added = @()
  $lines = [System.Collections.Generic.List[string]]::new()
  foreach ($line in [System.IO.File]::ReadAllLines($ProfilePath)) { $lines.Add($line) }
  foreach ($file in Get-ModuleFiles '.env.example') {
    $header = $false
    foreach ($line in [System.IO.File]::ReadAllLines($file)) {
      if ($line -notmatch '^([A-Z][A-Z0-9_]*)=') { continue }
      $key = $Matches[1]
      if (@($lines | Where-Object { $_ -match "^\s*$([regex]::Escape($key))=" }).Count -gt 0) { continue }
      if ($line -match '^[A-Z0-9_]+=change-me' -and $key -match '(PASSWORD|SECRET|_KEY)$') { $line = "$key=$(New-RandomSecret)" }
      if (-not $header) { $lines.Add(''); $lines.Add("# 由 deploy/modules/$(Split-Path $file -Leaf) 補上（說明見該檔）"); $header = $true }
      $lines.Add($line)
      $added += $key
    }
  }
  if ($added.Count -gt 0) { Write-TextFile $ProfilePath $lines.ToArray() }
  return $added
}

# 執行外部程式並把輸出顯示在畫面上，回傳結束碼。暫時把錯誤處理改為 Continue：
# Windows PowerShell 5.1 在 Stop 模式下，外部程式寫到 stderr 的進度訊息會被當成例外中斷腳本。
function Invoke-Native([string]$File, [string[]]$Arguments, $InputText = $null) {
  $ErrorActionPreference = 'Continue'
  if ($null -ne $InputText) { $InputText | & $File @Arguments | Out-Host } else { & $File @Arguments | Out-Host }
  return $LASTEXITCODE
}
# 執行外部程式但不顯示輸出，回傳 @{ Code; Output }。
function Invoke-Quiet([string]$File, [string[]]$Arguments) {
  $ErrorActionPreference = 'Continue'
  $output = & $File @Arguments 2>$null
  return [pscustomobject]@{ Code = $LASTEXITCODE; Output = (@($output) -join "`n").Trim() }
}

function Get-DcArgs([string[]]$Arguments) {
  $result = @('compose', '-f', (Join-Path $script:RepoRoot 'deploy/compose.yaml'))
  foreach ($file in Get-ModuleFiles '.compose.yaml') { $result += @('-f', $file) }
  $result += @('--project-directory', $script:RepoRoot, '--env-file', $script:ConfPath)
  foreach ($file in Get-ModuleFiles '.conf') { $result += @('--env-file', $file) }
  return $result + @('--env-file', $script:EnvPath) + $Arguments
}
# compose 指令；檔案路徑以專案根目錄為準，呼叫端不必先切換資料夾。
function Invoke-Dc([string[]]$Arguments, $InputText = $null) {
  if (-not (Test-Path -LiteralPath $script:EnvPath)) { Fail '找不到 deploy/.env，請先執行 .\deploy\deploy.ps1 -Environment <環境>。' }
  return Invoke-Native 'docker' (Get-DcArgs $Arguments) $InputText
}
function Invoke-DcQuiet([string[]]$Arguments) { return Invoke-Quiet 'docker' (Get-DcArgs $Arguments) }

function Assert-Docker {
  if ((Invoke-Quiet 'docker' @('info')).Code -ne 0) { Fail 'Docker 沒有在執行，或目前使用者沒有權限。' }
}

function Get-ImageTag { $tag = EnvV 'IMAGE_TAG'; if ($tag) { return $tag } else { return 'latest' } }

# 自建映像清單：每項為 @{ Dockerfile; Name }。
function Get-AppImages {
  $items = @()
  foreach ($item in Get-ConfList 'APP_IMAGES') {
    $parts = $item -split '=', 2
    $items += [pscustomobject]@{ Dockerfile = $parts[0]; Name = $parts[1] }
  }
  return $items
}
function Get-BaseImages { return @(Get-ConfList 'BASE_IMAGES') }

# 建置所有自建映像；不用 docker compose build，原因見 compose-lib.sh。公開網站對外網址（PUBLIC_SITE_URL）有值時才傳給建置。
function Build-Images([string]$Tag, [string]$BasePath, [string]$Platform = '', [string]$SiteUrl = '') {
  foreach ($image in Get-AppImages) {
    Info "建置 $($image.Name):$Tag…"
    $arguments = @('buildx', 'build')
    if ($Platform) { $arguments += @('--platform', $Platform) }
    $arguments += @('--provenance=false', '--sbom=false', '--load', '--build-arg', "OUTER_BASE_PATH=$BasePath",
      '-f', (Join-Path $script:RepoRoot $image.Dockerfile), '-t', "$($image.Name):$Tag")
    if ($SiteUrl) { $arguments += @('--build-arg', "PUBLIC_SITE_URL=$SiteUrl") }
    $arguments += $script:RepoRoot
    $env:DOCKER_BUILDKIT = '1'
    if ((Invoke-Native 'docker' $arguments) -ne 0) { return $false }
  }
  return $true
}

function Test-UsesDb { return (Conf 'DB_ENGINE') -eq 'mariadb' }
function Get-DbContainer { $name = EnvV 'SHARED_DB_CONTAINER'; if ($name) { return $name } else { return 'mariadb' } }
function Get-DbNetwork { $name = EnvV 'SHARED_DB_NETWORK'; if ($name) { return $name } else { return 'mariadb-network' } }
function Test-DbRunning {
  $names = (Invoke-Quiet 'docker' @('ps', '--format', '{{.Names}}')).Output -split "`n"
  return $names -contains (Get-DbContainer)
}

# 以 root 在共用 MariaDB 執行指令；密碼以環境變數傳入，不出現在處理程序參數裡。
function Invoke-DbExec([string[]]$Arguments, [switch]$Quiet, $InputText = $null) {
  $env:MYSQL_PWD = EnvV 'DB_ROOT_PASSWORD'
  try {
    $full = @('exec', '-i', '-e', 'MYSQL_PWD', (Get-DbContainer)) + $Arguments
    if ($Quiet) { return Invoke-Quiet 'docker' $full }
    return Invoke-Native 'docker' $full $InputText
  } finally { Remove-Item Env:MYSQL_PWD -ErrorAction SilentlyContinue }
}
function Invoke-DbQuery([string]$Sql, [string]$Database = '') {
  $arguments = @('mariadb', '-uroot', '-N', '-B', '-e', $Sql)
  if ($Database) { $arguments += $Database }
  return Invoke-DbExec $arguments -Quiet
}

function Get-VolumeName([string]$Volume) { return "$(Conf 'PROJECT')_$Volume" }

# 在 HEALTH_SERVICE 容器內以 wget 檢查 HEALTH_URL，回應需包含 HEALTH_EXPECT；最多等 TimeoutSeconds 秒。
function Wait-Healthy([int]$TimeoutSeconds = 150) {
  $service = Conf 'HEALTH_SERVICE'; $url = Conf 'HEALTH_URL'; $expect = Conf 'HEALTH_EXPECT'
  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  while ((Get-Date) -lt $deadline) {
    $result = Invoke-DcQuiet @('exec', '-T', $service, 'wget', '-qO-', $url)
    if ($result.Code -eq 0 -and (-not $expect -or $result.Output.Contains($expect))) { return $true }
    Start-Sleep -Seconds 3
  }
  return $false
}
