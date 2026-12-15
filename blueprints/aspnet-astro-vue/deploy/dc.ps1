# docker compose 的薄包裝（Windows 主機用）：自動帶上 deploy/compose.yaml、deploy/deploy.conf 與 deploy/.env，其餘參數原樣往下傳。
# 日常維運一律用這支，不要直接下 docker compose。本檔為藍圖固定檔；macOS／Linux 用 dc.sh。
#
#   .\deploy\dc.ps1 ps
#   .\deploy\dc.ps1 logs -f api
#   .\deploy\dc.ps1 restart
. (Join-Path $PSScriptRoot 'compose-lib.ps1')

exit (Invoke-Dc ([string[]]$args))
