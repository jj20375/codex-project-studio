#!/usr/bin/env bash
# 主機（或 Hyper-V／VirtualBox 的 VM、Mac 的 Docker Desktop）自睡眠甦醒後：校正時鐘、重新啟動本專案的服務並等待就緒。
# 睡眠會讓 VM 內的時鐘停住，甦醒後時間落後，登入 token 的效期判斷、TLS 驗證都會出錯；資料庫連線池也可能停在斷線狀態。
# 常駐不睡眠的伺服器不需要這支。本檔為藍圖固定檔；Windows 主機用同名的 repair-after-wakeup.ps1。
#
#   ./deploy/repair-after-wakeup.sh
set -euo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=deploy/compose-lib.sh
source "${script_dir}/compose-lib.sh"

require_docker

# 1. 校正時鐘：Linux 主機用 chrony／systemd-timesyncd；Mac 的 Docker Desktop VM 以特權容器把硬體時鐘寫回系統時鐘。
info "校正時鐘…"
if [[ "$(uname -s)" == "Linux" ]]; then
  if command -v chronyc >/dev/null 2>&1; then sudo -n chronyc makestep >/dev/null 2>&1 || warn "chronyc makestep 需要 sudo 權限，略過。"
  elif command -v timedatectl >/dev/null 2>&1; then sudo -n systemctl restart systemd-timesyncd >/dev/null 2>&1 || warn "重新啟動 systemd-timesyncd 需要 sudo 權限，略過。"
  else warn "找不到 chronyc 或 timedatectl，略過時鐘校正。"
  fi
else
  docker run --rm --privileged alpine:3.20 hwclock -s >/dev/null 2>&1 || warn "無法校正 Docker VM 的時鐘，略過。"
fi

# 2. 共用資料庫先起來，應用服務重啟後才連得到。
if uses_db && ! db_running; then
  docker start "$(db_container_name)" >/dev/null 2>&1 && info "已啟動共用 $(db_label) $(db_container_name)。" || warn "共用 $(db_label) $(db_container_name) 沒有在執行，請確認。"
fi

# 3. 重新啟動本專案的服務，重建網路監聽與資料庫連線池。
info "重新啟動服務…"
dc restart
if wait_healthy 120; then
  echo "[OK] 服務已就緒。"
else
  fail "服務重新啟動後沒有就緒，請查看：./deploy/dc.sh logs --tail=100"
fi
