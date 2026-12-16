# 備份本專案的資料庫（只有 deploy.conf 的 DB_NAME）與 BACKUP_VOLUMES 列出的 volume，輸出到專案根目錄的 backups\。
# Windows 主機用；macOS／Linux 用 backup.sh。本檔為藍圖固定檔。
#
#   .\deploy\backup.ps1
#   .\deploy\backup.ps1 -KeepDays 14
#
# 排程：工作排程器新增每日工作，動作為 powershell.exe -NoProfile -ExecutionPolicy Bypass -File <專案>\deploy\backup.ps1
param([int]$KeepDays = -1)
. (Join-Path $PSScriptRoot 'compose-lib.ps1')

if (-not (Test-Path -LiteralPath $script:EnvPath)) { Fail '找不到 deploy/.env，請先執行 .\deploy\deploy.ps1 -Environment <環境>。' }
if ($KeepDays -lt 0) { $configured = EnvV 'BACKUP_KEEP_DAYS'; if ($configured) { $KeepDays = [int]$configured } else { $KeepDays = 7 } }
$backupRoot = Join-Path $script:RepoRoot 'backups'
$timestamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$made = 0

# ── 資料庫 ───────────────────────────────────────────────────
if (Test-UsesDb) {
  $dbName = Conf 'DB_NAME'
  $label = Get-DbLabel
  if (-not (Test-DbRunning)) { Fail "找不到執行中的共用 $label（$(Get-DbContainer)）。" }
  # 登入失敗與「沒有資料庫」都必須讓腳本失敗：排程備份若在密碼失效後仍回報成功，會一直沒有備份卻沒人發現。
  $exists = Test-DbExists $dbName
  if ($exists.Code -ne 0) { Fail "無法以管理者帳號登入共用 $label，請確認 DB_ROOT_PASSWORD。" }
  if ($exists.Output -ne '1') { Fail "共用 $label 上沒有 $dbName，沒有東西可備份。" }
  $dir = Join-Path $backupRoot (Get-DbBackupDir)
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  $out = Join-Path $dir "${dbName}_$timestamp$(Get-DbBackupSuffix)"
  if (-not (Invoke-DbDump $dbName $out)) { Remove-Item -LiteralPath $out -ErrorAction SilentlyContinue; Fail "匯出 $dbName 失敗。" }
  Write-Host "[OK] 資料庫備份：$out"
  $made++
}

# ── volume ───────────────────────────────────────────────────
foreach ($volume in (Get-ConfList 'BACKUP_VOLUMES')) {
  $actual = Get-VolumeName $volume
  if ((Invoke-Quiet 'docker' @('volume', 'inspect', $actual)).Code -ne 0) { Warn "找不到 volume $actual（可能還沒部署過），略過。"; continue }
  $dir = Join-Path $backupRoot 'volumes'
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  $name = "${volume}_$timestamp.tar.gz"
  if ((Invoke-Native 'docker' @('run', '--rm', '-v', "${actual}:/data:ro", '-v', "${dir}:/backup", 'alpine:3.20', 'tar', 'czf', "/backup/$name", '-C', '/data', '.')) -ne 0) { Fail "備份 volume $volume 失敗。" }
  Write-Host "[OK] volume 備份：$(Join-Path $dir $name)"
  $made++
}
if ($made -eq 0) { Fail '這個專案沒有資料庫也沒有設定 BACKUP_VOLUMES（deploy.conf 或 deploy/modules/*.conf），沒有東西可備份。' }

# 清理放在備份都成功之後：避免舊備份刪了、新備份卻不完整。
Get-ChildItem -Path $backupRoot -Recurse -File -Include '*.sql.gz', '*.bak.gz', '*.tar.gz' | Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-$KeepDays) } | ForEach-Object {
  Write-Host "[清理] 刪除逾期備份：$($_.FullName)"
  Remove-Item -LiteralPath $_.FullName
}
Write-Host '==== 備份完成 ===='
exit 0
