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
# 共用資料庫的名稱在 deploy/.env 可留空（用資料庫模組的預設名稱），以環境變數帶入；環境變數的優先順序高於 env-file。
function Set-SharedDbEnv { $env:SHARED_DB_CONTAINER = Get-DbContainer; $env:SHARED_DB_NETWORK = Get-DbNetwork }
function Invoke-Dc([string[]]$Arguments, $InputText = $null) {
  if (-not (Test-Path -LiteralPath $script:EnvPath)) { Fail '找不到 deploy/.env，請先執行 .\deploy\deploy.ps1 -Environment <環境>。' }
  Set-SharedDbEnv
  return Invoke-Native 'docker' (Get-DcArgs $Arguments) $InputText
}
function Invoke-DcQuiet([string[]]$Arguments) { Set-SharedDbEnv; return Invoke-Quiet 'docker' (Get-DcArgs $Arguments) }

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

# ── 共用資料庫 ───────────────────────────────────────────────
# 資料庫種類 DB_ENGINE：mariadb、postgresql、sqlserver 或 none，由 deploy/modules/db-*.conf 提供（沒有資料庫模組時看 deploy.conf）。
# 各函式與 compose-lib.sh 同名同義；二進位的備份檔一律在容器內壓縮或解壓，再以 docker cp 搬移，PowerShell 5.1 的管線會改寫二進位資料。

# 設定值：各模組 .conf 中最後一個非空的值，沒有時用 deploy.conf。
function Get-ConfValue([string]$Key) {
  $result = Conf $Key
  foreach ($file in Get-ModuleFiles '.conf') { $value = Get-EnvValue $Key $file; if ($value) { $result = $value } }
  return $result
}
function Get-DbEngine { $engine = Get-ConfValue 'DB_ENGINE'; if ($engine) { return $engine } else { return 'none' } }
function Test-UsesDb { return @('mariadb', 'postgresql', 'sqlserver') -contains (Get-DbEngine) }
function Get-DbLabel { switch (Get-DbEngine) { 'postgresql' { 'PostgreSQL' } 'sqlserver' { 'SQL Server' } default { 'MariaDB' } } }
# 共用資料庫的 container 與 network：deploy/.env 有設定就用它，否則用資料庫模組的預設名稱。
function Get-DbContainer {
  $name = EnvV 'SHARED_DB_CONTAINER'; if (-not $name) { $name = Get-ConfValue 'SHARED_DB_DEFAULT_CONTAINER' }
  if ($name) { return $name } else { return 'shared-mariadb' }
}
function Get-DbNetwork {
  $name = EnvV 'SHARED_DB_NETWORK'; if (-not $name) { $name = Get-ConfValue 'SHARED_DB_DEFAULT_NETWORK' }
  if ($name) { return $name } else { return 'shared-db' }
}
function Test-DbRunning {
  $names = (Invoke-Quiet 'docker' @('ps', '--format', '{{.Names}}')).Output -split "`n"
  return $names -contains (Get-DbContainer)
}

# SQL Server 容器內的 sqlcmd（mssql-tools18；-C 信任容器的自簽憑證，-b 讓錯誤回傳非 0）。
$script:SqlCmd = '/opt/mssql-tools18/bin/sqlcmd'

# 以管理者帳號（MariaDB root、PostgreSQL postgres、SQL Server sa）在共用資料庫執行指令；密碼以環境變數傳入，不出現在處理程序參數裡。
function Invoke-DbExec([string[]]$Arguments, [switch]$Quiet, $InputText = $null) {
  $variable = switch (Get-DbEngine) { 'postgresql' { 'PGPASSWORD' } 'sqlserver' { 'SQLCMDPASSWORD' } default { 'MYSQL_PWD' } }
  Set-Item "Env:$variable" (EnvV 'DB_ROOT_PASSWORD')
  try {
    $full = @('exec', '-i', '-e', $variable, (Get-DbContainer)) + $Arguments
    if ($Quiet) { return Invoke-Quiet 'docker' $full }
    return Invoke-Native 'docker' $full $InputText
  } finally { Remove-Item "Env:$variable" -ErrorAction SilentlyContinue }
}
# 執行一句查詢，回傳 @{ Code; Output }（不含欄名，每列一行）。
function Invoke-DbQuery([string]$Sql, [string]$Database = '') {
  switch (Get-DbEngine) {
    'postgresql' { $db = if ($Database) { $Database } else { 'postgres' }; return Invoke-DbExec @('psql', '-U', 'postgres', '-X', '-tA', '-v', 'ON_ERROR_STOP=1', '-d', $db, '-c', $Sql) -Quiet }
    'sqlserver' {
      $db = if ($Database) { $Database } else { 'master' }
      $result = Invoke-DbExec @($script:SqlCmd, '-C', '-b', '-S', 'localhost', '-U', 'sa', '-d', $db, '-h', '-1', '-W', '-Q', "SET NOCOUNT ON; $Sql") -Quiet
      return [pscustomobject]@{ Code = $result.Code; Output = ($result.Output -replace "`r", '').Trim() }
    }
    default { $arguments = @('mariadb', '-uroot', '-N', '-B', '-e', $Sql); if ($Database) { $arguments += $Database }; return Invoke-DbExec $arguments -Quiet }
  }
}
# 從標準輸入執行一段 SQL，回傳結束碼。
function Invoke-DbScript([string]$Sql, [string]$Database = '') {
  switch (Get-DbEngine) {
    'postgresql' { $db = if ($Database) { $Database } else { 'postgres' }; return Invoke-DbExec @('psql', '-U', 'postgres', '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-d', $db) -InputText $Sql }
    'sqlserver' { $db = if ($Database) { $Database } else { 'master' }; return Invoke-DbExec @($script:SqlCmd, '-C', '-b', '-S', 'localhost', '-U', 'sa', '-d', $db) -InputText $Sql }
    default { $arguments = @('mariadb', '-uroot'); if ($Database) { $arguments += $Database }; return Invoke-DbExec $arguments -InputText $Sql }
  }
}
# 資料庫是否存在：回傳 @{ Code; Output }，Output 為 1 或 0。
function Test-DbExists([string]$Name) {
  switch (Get-DbEngine) {
    'postgresql' { return Invoke-DbQuery "SELECT COUNT(*) FROM pg_database WHERE datname = '$Name';" }
    'sqlserver' { return Invoke-DbQuery "SELECT COUNT(*) FROM sys.databases WHERE name = N'$Name';" }
    default { return Invoke-DbQuery "SELECT COUNT(*) FROM information_schema.schemata WHERE schema_name = '$Name';" }
  }
}
# EF Core 的 migration 紀錄表是否存在：回傳 1 或 0。
function Get-DbTableExists([string]$Database, [string]$Table) {
  switch (Get-DbEngine) {
    'postgresql' { return (Invoke-DbQuery "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name = '$Table';" $Database).Output }
    'sqlserver' { return (Invoke-DbQuery "SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = N'$Table';" $Database).Output }
    default { return (Invoke-DbQuery "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = '$Database' AND table_name = '$Table';").Output }
  }
}
# 資料庫中最新的 migration 代號；沒有時回傳空字串。
function Get-DbLatestMigration([string]$Database, [string]$Table) {
  switch (Get-DbEngine) {
    'postgresql' { return (Invoke-DbQuery "SELECT COALESCE(MAX(`"MigrationId`"), '') FROM `"$Table`";" $Database).Output }
    'sqlserver' { return (Invoke-DbQuery "SELECT COALESCE(MAX(MigrationId), '') FROM [$Table];" $Database).Output }
    default { return (Invoke-DbQuery "SELECT COALESCE(MAX(MigrationId), '') FROM ``$Table``;" $Database).Output }
  }
}

# 建立本專案的資料庫與帳號（可重複執行），每次都把帳號密碼重設為 DB_PASSWORD；回傳結束碼。
function Invoke-DbEnsureProject([string]$Name, [string]$User, [string]$Password) {
  switch (Get-DbEngine) {
    'postgresql' {
      $sql = @"
DO `$`$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = '$User') THEN CREATE ROLE "$User" LOGIN PASSWORD '$Password';
  ELSE ALTER ROLE "$User" WITH LOGIN PASSWORD '$Password'; END IF;
END `$`$;
SELECT 'CREATE DATABASE "$Name" OWNER "$User" ENCODING ''UTF8'' TEMPLATE template0'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = '$Name')\gexec
ALTER DATABASE "$Name" OWNER TO "$User";
REVOKE ALL ON DATABASE "$Name" FROM PUBLIC;
"@
    }
    'sqlserver' {
      # 登入帳號關閉密碼原則檢查：DB_PASSWORD 由部署腳本產生的十六進位亂數不一定含大寫與符號；sa 密碼仍須符合複雜度。
      $sql = @"
IF DB_ID(N'$Name') IS NULL CREATE DATABASE [$Name] COLLATE Chinese_Taiwan_Stroke_90_CI_AS_SC;
GO
IF SUSER_ID(N'$User') IS NULL CREATE LOGIN [$User] WITH PASSWORD = N'$Password', CHECK_POLICY = OFF, DEFAULT_DATABASE = [$Name];
ELSE ALTER LOGIN [$User] WITH PASSWORD = N'$Password', CHECK_POLICY = OFF;
GO
USE [$Name];
IF USER_ID(N'$User') IS NULL CREATE USER [$User] FOR LOGIN [$User];
ELSE ALTER USER [$User] WITH LOGIN = [$User];
ALTER ROLE db_owner ADD MEMBER [$User];
GO
"@
    }
    default {
      $sql = @"
CREATE DATABASE IF NOT EXISTS ``$Name`` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS '$User'@'%' IDENTIFIED BY '$Password';
ALTER USER '$User'@'%' IDENTIFIED BY '$Password';
GRANT ALL PRIVILEGES ON ``$Name``.* TO '$User'@'%';
FLUSH PRIVILEGES;
"@
    }
  }
  return Invoke-DbScript $sql
}

# 備份檔的資料夾名稱與副檔名：MariaDB、PostgreSQL 為 SQL 文字（.sql.gz），SQL Server 為 BACKUP DATABASE 的 .bak.gz。
function Get-DbBackupDir { return Get-DbEngine }
function Get-DbBackupSuffix { if ((Get-DbEngine) -eq 'sqlserver') { return '.bak.gz' } else { return '.sql.gz' } }

# 匯出資料庫到 OutFile（gzip）；在容器內產生並壓縮後再 docker cp 出來。回傳 $true 表示成功。
function Invoke-DbDump([string]$Name, [string]$OutFile) {
  $container = Get-DbContainer
  $stamp = Get-Date -Format 'yyyyMMddHHmmss'
  switch (Get-DbEngine) {
    'postgresql' {
      $inside = "/tmp/$Name-$stamp.sql.gz"
      $code = Invoke-DbExec @('sh', '-c', "pg_dump -U postgres --no-owner --no-privileges $Name | gzip -c > $inside")
    }
    'sqlserver' {
      # COPY_ONLY 不影響主機既有的備份鏈；BACKUP DATABASE 只能寫到容器內的檔案。
      $raw = "/var/opt/mssql/backup/$Name-$stamp.bak"; $inside = "$raw.gz"
      [void](Invoke-Quiet 'docker' @('exec', $container, 'mkdir', '-p', '/var/opt/mssql/backup'))
      $code = (Invoke-DbQuery "BACKUP DATABASE [$Name] TO DISK = N'$raw' WITH COPY_ONLY, INIT, FORMAT;").Code
      if ($code -eq 0) { $code = (Invoke-Quiet 'docker' @('exec', $container, 'gzip', '-f', $raw)).Code }
    }
    default {
      $inside = "/tmp/$Name-$stamp.sql.gz"
      $code = Invoke-DbExec @('sh', '-c', "mariadb-dump -uroot --single-transaction --routines --triggers $Name | gzip -c > $inside")
    }
  }
  if ($code -eq 0) { $code = Invoke-Native 'docker' @('cp', "${container}:$inside", $OutFile) }
  [void](Invoke-Quiet 'docker' @('exec', $container, 'rm', '-f', $inside))
  return $code -eq 0
}

# 以備份檔重建資料庫（先刪除再建立），再把擁有權或權限交給本專案帳號。回傳 $true 表示成功。
function Invoke-DbRestore([string]$File, [string]$Name, [string]$User) {
  $container = Get-DbContainer
  $folder = if ((Get-DbEngine) -eq 'sqlserver') { '/var/opt/mssql/backup' } else { '/tmp' }
  [void](Invoke-Quiet 'docker' @('exec', $container, 'mkdir', '-p', $folder))
  $inside = "$folder/restore-" + [IO.Path]::GetFileName($File)
  # 先把檔案複製進容器再匯入：PowerShell 5.1 的管線會改寫二進位與非 ASCII 資料。
  if ((Invoke-Native 'docker' @('cp', $File, "${container}:$inside")) -ne 0) { return $false }
  $reader = if ($File.EndsWith('.gz')) { "gzip -dc $inside" } else { "cat $inside" }
  try {
    switch (Get-DbEngine) {
      'postgresql' {
        if ((Invoke-DbQuery "DROP DATABASE IF EXISTS `"$Name`" WITH (FORCE);").Code -ne 0) { return $false }
        if ((Invoke-DbQuery "CREATE DATABASE `"$Name`" OWNER `"$User`" ENCODING 'UTF8' TEMPLATE template0;").Code -ne 0) { return $false }
        # 以本專案帳號匯入，資料表的擁有者就是它；dump 以 --no-owner 產生，不會改回其他帳號。
        $env:PGPASSWORD = EnvV 'DB_PASSWORD'
        try { $code = Invoke-Native 'docker' @('exec', '-e', 'PGPASSWORD', $container, 'sh', '-c', "$reader | psql -X -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -U $User -d $Name > /dev/null") }
        finally { Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue }
        return $code -eq 0
      }
      'sqlserver' {
        $bak = $inside
        if ($File.EndsWith('.gz')) {
          $bak = $inside.Substring(0, $inside.Length - 3)
          if ((Invoke-Quiet 'docker' @('exec', $container, 'sh', '-c', "gzip -dc $inside > $bak")).Code -ne 0) { return $false }
        }
        # 備份內的邏輯檔名可能來自別台主機，依 FILELISTONLY 的結果搬到這台的預設資料夾。
        $list = Invoke-DbExec @($script:SqlCmd, '-C', '-b', '-S', 'localhost', '-U', 'sa', '-h', '-1', '-W', '-s', '|', '-Q', "SET NOCOUNT ON; RESTORE FILELISTONLY FROM DISK = N'$bak';") -Quiet
        if ($list.Code -ne 0) { return $false }
        $moves = ''
        foreach ($row in ($list.Output -replace "`r", '') -split "`n") {
          $columns = $row -split '\|'
          if ($columns.Count -lt 3 -or -not $columns[0]) { continue }
          $target = if ($columns[2] -eq 'L') { "/var/opt/mssql/data/${Name}_log.ldf" } else { "/var/opt/mssql/data/$Name.mdf" }
          $moves += ", MOVE N'$($columns[0])' TO N'$target'"
        }
        $sql = @"
IF DB_ID(N'$Name') IS NOT NULL ALTER DATABASE [$Name] SET SINGLE_USER WITH ROLLBACK IMMEDIATE;
GO
RESTORE DATABASE [$Name] FROM DISK = N'$bak' WITH REPLACE$moves;
GO
ALTER DATABASE [$Name] SET MULTI_USER;
GO
"@
        $code = Invoke-DbScript $sql
        if ($bak -ne $inside) { [void](Invoke-Quiet 'docker' @('exec', $container, 'rm', '-f', $bak)) }
        if ($code -ne 0) { return $false }
        # 資料庫使用者以 SID 對應登入帳號；從別台主機搬來的備份 SID 不同，重新對應到這台的登入帳號。
        $sql = @"
IF USER_ID(N'$User') IS NULL CREATE USER [$User] FOR LOGIN [$User];
ELSE ALTER USER [$User] WITH LOGIN = [$User];
ALTER ROLE db_owner ADD MEMBER [$User];
GO
"@
        return (Invoke-DbScript $sql $Name) -eq 0
      }
      default {
        if ((Invoke-DbExec @('mariadb', '-uroot', '-e', "DROP DATABASE IF EXISTS ``$Name``; CREATE DATABASE ``$Name`` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;")) -ne 0) { return $false }
        if ((Invoke-DbExec @('sh', '-c', "$reader | mariadb -uroot $Name")) -ne 0) { return $false }
        # 授權不在 dump 裡；從別台機器搬來的備份，這台的帳號未必有這個庫的權限，一律補授權。
        return (Invoke-DbExec @('mariadb', '-uroot', '-e', "GRANT ALL PRIVILEGES ON ``$Name``.* TO '$User'@'%'; FLUSH PRIVILEGES;")) -eq 0
      }
    }
  } finally { [void](Invoke-Quiet 'docker' @('exec', $container, 'rm', '-f', $inside)) }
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
