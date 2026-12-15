# 還原 backup.ps1／backup.sh 產生的備份（Windows 主機用；macOS／Linux 用 restore.sh）。本檔為藍圖固定檔。
# 破壞性操作：會 DROP 並重建本專案的資料庫、清空 BACKUP_VOLUMES 列出的 volume，預設要求輸入 yes 確認。
#
#   .\deploy\restore.ps1                      還原 backups\ 下最新的資料庫與各 volume 備份
#   .\deploy\restore.ps1 -DbFile <路徑>       指定資料庫備份（.sql 或 .sql.gz）
#   .\deploy\restore.ps1 -SkipDb              只還原 volume
#   .\deploy\restore.ps1 -SkipVolumes         只還原資料庫
#   .\deploy\restore.ps1 -Yes                 跳過確認
#   .\deploy\restore.ps1 -NoRestart           還原後不把原本在跑的服務啟動回來（deploy.ps1 -RestoreBackup 使用）
param([string]$DbFile = '', [switch]$SkipDb, [switch]$SkipVolumes, [switch]$Yes, [switch]$NoRestart)
. (Join-Path $PSScriptRoot 'compose-lib.ps1')

if (-not (Test-Path -LiteralPath $script:EnvPath)) { Fail '找不到 deploy/.env。' }
$backupRoot = Join-Path $script:RepoRoot 'backups'
# 資料庫名稱只取自 deploy.conf，不從備份檔名推得，避免檔名怪異時 DROP 到共用 MariaDB 上別的專案。
$dbName = Conf 'DB_NAME'
$dbUser = Conf 'DB_USER'

if (-not (Test-UsesDb)) { $SkipDb = $true }
if (-not $SkipDb) {
  if ($DbFile) {
    if (-not (Test-Path -LiteralPath $DbFile)) { Fail "找不到 $DbFile。" }
    $DbFile = (Resolve-Path -LiteralPath $DbFile).Path
  } else {
    $latest = Get-ChildItem -Path (Join-Path $backupRoot 'mariadb') -Filter "${dbName}_*.sql*" -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if ($latest) { $DbFile = $latest.FullName } else { Write-Host "[提醒] backups\mariadb 沒有 $dbName 的備份，略過資料庫。"; $SkipDb = $true }
  }
}
$volumeFiles = @()
if (-not $SkipVolumes) {
  foreach ($volume in ((Conf 'BACKUP_VOLUMES') -split '\s+' | Where-Object { $_ })) {
    $latest = Get-ChildItem -Path (Join-Path $backupRoot 'volumes') -Filter "${volume}_*.tar.gz" -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if ($latest) { $volumeFiles += [pscustomobject]@{ Volume = $volume; File = $latest } } else { Write-Host "[提醒] 沒有 volume $volume 的備份，維持原狀。" }
  }
}
if ($SkipDb -and $volumeFiles.Count -eq 0) { Fail '沒有任何可還原的備份。' }

Write-Host '準備還原：'
if (-not $SkipDb) { Write-Host "  資料庫：$DbFile → $dbName" }
foreach ($entry in $volumeFiles) { Write-Host "  volume：$($entry.File.FullName) → $(Get-VolumeName $entry.Volume)" }
Write-Host '此操作會覆蓋上面列出的資料，無法復原成還原前的狀態（需要時請先執行 .\deploy\backup.ps1）。'
if (-not $Yes) {
  $confirm = Read-Host '確定要繼續嗎？（輸入 yes 確認）'
  if ($confirm -ne 'yes') { Write-Host '已取消。'; exit 0 }
}

# 還原期間先停掉本專案的服務；不論成功或中途失敗，都把原本在跑的服務啟動回來。
$running = @((Invoke-DcQuiet @('ps', '--status', 'running', '--services')).Output -split "`n" | Where-Object { $_ })
if ($running.Count -gt 0) { [void](Invoke-Dc (@('stop') + $running)) }
try {
  if (-not $SkipDb) {
    $container = Get-DbContainer
    if (-not (Test-DbRunning)) { Fail "找不到執行中的共用 MariaDB（$container）。" }
    Info "重建 $dbName…"
    if ((Invoke-DbExec @('mariadb', '-uroot', '-e', "DROP DATABASE IF EXISTS ``$dbName``; CREATE DATABASE ``$dbName`` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;")) -ne 0) { Fail "重建 $dbName 失敗。" }
    # 先把檔案複製進容器再匯入：PowerShell 5.1 的管線會改寫二進位與非 ASCII 資料。
    $inside = '/tmp/restore-' + [IO.Path]::GetFileName($DbFile)
    if ((Invoke-Native 'docker' @('cp', $DbFile, "${container}:$inside")) -ne 0) { Fail '複製備份到資料庫容器失敗。' }
    $reader = if ($DbFile.EndsWith('.gz')) { "gzip -dc $inside" } else { "cat $inside" }
    $code = Invoke-DbExec @('sh', '-c', "$reader | mariadb -uroot $dbName")
    [void](Invoke-Quiet 'docker' @('exec', $container, 'rm', '-f', $inside))
    if ($code -ne 0) { Fail "匯入 $dbName 失敗。" }
    # 授權不在 dump 裡；從別台機器搬來的備份，這台的帳號未必有這個庫的權限，一律補授權。
    [void](Invoke-DbExec @('mariadb', '-uroot', '-e', "GRANT ALL PRIVILEGES ON ``$dbName``.* TO '$dbUser'@'%'; FLUSH PRIVILEGES;"))
    Write-Host "[OK] $dbName 還原完成。"
  }
  foreach ($entry in $volumeFiles) {
    $actual = Get-VolumeName $entry.Volume
    # volume 須由 compose 建立（帶 compose 標籤），否則之後啟動時 compose 會警告不是它建立的。
    if ((Invoke-Quiet 'docker' @('volume', 'inspect', $actual)).Code -ne 0) { [void](Invoke-Dc @('up', '--no-start')) }
    Info "還原 volume $actual…"
    $code = Invoke-Native 'docker' @('run', '--rm', '-v', "${actual}:/data", '-v', "$($entry.File.DirectoryName):/backup:ro", 'alpine:3.20', 'sh', '-c', "find /data -mindepth 1 -delete && tar xzf /backup/$($entry.File.Name) -C /data")
    if ($code -ne 0) { Fail "還原 volume $actual 失敗。" }
    Write-Host "[OK] $actual 還原完成。"
  }
} finally {
  if (-not $NoRestart -and $running.Count -gt 0) {
    Info "重新啟動：$($running -join ' ')"
    [void](Invoke-Dc (@('start') + $running))
  }
}
Write-Host '==== 還原完成 ===='
exit 0
