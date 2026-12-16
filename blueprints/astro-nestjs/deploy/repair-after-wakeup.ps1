# Windows 主機（Docker Desktop／WSL2）自睡眠甦醒後：校正 WSL 時鐘、重新啟動本專案的服務並等待就緒（macOS／Linux 用 repair-after-wakeup.sh）。
# 睡眠會讓 WSL2 內的時鐘停住，甦醒後時間落後，登入 token 的效期判斷、TLS 驗證都會出錯；資料庫連線池也可能停在斷線狀態。
# 常駐不睡眠的伺服器不需要這支；需要時用工作排程器在「系統喚醒」事件觸發。本檔為藍圖固定檔。
#
#   .\deploy\repair-after-wakeup.ps1
. (Join-Path $PSScriptRoot 'compose-lib.ps1')

Assert-Docker

Info '校正時鐘…'
if (Get-Command 'wsl' -ErrorAction SilentlyContinue) {
  if ((Invoke-Quiet 'wsl' @('-d', 'docker-desktop', '-u', 'root', 'hwclock', '-s')).Code -ne 0) { Warn '無法校正 WSL 時鐘，略過。' }
} elseif ((Invoke-Quiet 'docker' @('run', '--rm', '--privileged', 'alpine:3.20', 'hwclock', '-s')).Code -ne 0) {
  Warn '無法校正 Docker VM 的時鐘，略過。'
}

if ((Test-UsesDb) -and -not (Test-DbRunning)) {
  if ((Invoke-Quiet 'docker' @('start', (Get-DbContainer))).Code -eq 0) { Info "已啟動共用 $(Get-DbLabel) $(Get-DbContainer)。" } else { Warn "共用 $(Get-DbLabel) $(Get-DbContainer) 沒有在執行，請確認。" }
}

Info '重新啟動服務…'
if ((Invoke-Dc @('restart')) -ne 0) { Fail '重新啟動失敗。' }
if (Wait-Healthy 120) { Write-Host '[OK] 服務已就緒。' -ForegroundColor Green } else { Fail '服務重新啟動後沒有就緒，請查看：.\deploy\dc.ps1 logs --tail=100' }
exit 0
