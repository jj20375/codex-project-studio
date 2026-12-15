#!/usr/bin/env bash
# 在主機上的共用 MariaDB 建立本專案的資料庫與帳號，可重複執行。本檔為藍圖固定檔。
#
# 資料庫與帳號名稱來自 deploy/deploy.conf（DB_NAME、DB_USER），帳號只授權本專案的資料庫；
# 每次執行都把帳號密碼重設為 deploy/.env 的 DB_PASSWORD。root 密碼只在這裡與備份／還原使用，不交給應用容器。
#
#   ./deploy/ensure-shared-db.sh                 共用 MariaDB 必須已在執行
#   ./deploy/ensure-shared-db.sh --start-server  主機上還沒有時，用 deploy/shared-db/compose.yaml 啟動一個
set -euo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=deploy/compose-lib.sh
source "${script_dir}/compose-lib.sh"

start_server=false
for arg in "$@"; do
  case "$arg" in
    --start-server) start_server=true ;;
    *) fail "未知參數：$arg" ;;
  esac
done

[[ -f "$env_path" ]] || fail "找不到 deploy/.env，請先執行 ./deploy/deploy.sh --environment=<環境>。"
uses_db || { info "這個專案不使用資料庫（DB_ENGINE=$(conf DB_ENGINE)），略過。"; exit 0; }
container="$(db_container_name)"
network="$(db_network_name)"
db_name="$(conf DB_NAME)"
db_user="$(conf DB_USER)"
db_password="$(envv DB_PASSWORD)"
[[ -n "$db_password" ]] || fail "deploy/.env 缺少 DB_PASSWORD。"
[[ -n "$(envv DB_ROOT_PASSWORD)" ]] || fail "deploy/.env 缺少 DB_ROOT_PASSWORD（共用 MariaDB 的 root 密碼）。"
[[ "$db_name" =~ ^[a-z][a-z0-9_]*$ && "$db_user" =~ ^[a-z][a-z0-9_]*$ ]] || fail "deploy.conf 的 DB_NAME、DB_USER 須為 snake_case。"

if ! db_running; then
  if [[ "$start_server" != true ]]; then
    fail "找不到執行中的共用 MariaDB container：${container}。主機上還沒有共用資料庫時，加 --start-shared-db（deploy.sh）或 --start-server（本腳本）建立一個。"
  fi
  data_root="$(envv DATA_ROOT)"
  [[ -n "$data_root" ]] || fail "啟動共用 MariaDB 需要在 deploy/.env 設定 DATA_ROOT（資料庫檔案存放的主機資料夾）。"
  mkdir -p "${data_root}/shared-mariadb" 2>/dev/null || fail "無法建立 ${data_root}/shared-mariadb，請先執行：sudo mkdir -p ${data_root} && sudo chown \"\$USER\" ${data_root}"
  info "啟動共用 MariaDB（container ${container}，network ${network}）…"
  SHARED_DB_CONTAINER="$container" SHARED_DB_NETWORK="$network" SHARED_DB_DATA="${data_root}/shared-mariadb" \
    MARIADB_ROOT_PASSWORD="$(envv DB_ROOT_PASSWORD)" SHARED_DB_PORT="$(envv SHARED_DB_PORT)" \
    docker compose -f "${script_dir}/shared-db/compose.yaml" -p "$container" up -d
fi

docker network inspect "$network" >/dev/null 2>&1 \
  || fail "找不到 network「${network}」。請確認 SHARED_DB_NETWORK 與共用 MariaDB 所在的 network 相同。"

info "等待共用 MariaDB 可連線…"
ready=0
for _ in $(seq 1 40); do
  if db_query "SELECT 1;" >/dev/null 2>&1; then ready=1; break; fi
  sleep 3
done
[[ "$ready" == 1 ]] || fail "無法以 root 連線共用 MariaDB（${container}），請確認 DB_ROOT_PASSWORD。"

info "建立 ${db_name} 與 ${db_user}（可重複執行）…"
# 密碼以 SQL 字串傳入；deploy.sh 已擋下含引號與反斜線的密碼。
db_exec mariadb -uroot <<SQL
CREATE DATABASE IF NOT EXISTS \`${db_name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS '${db_user}'@'%' IDENTIFIED BY '${db_password}';
ALTER USER '${db_user}'@'%' IDENTIFIED BY '${db_password}';
GRANT ALL PRIVILEGES ON \`${db_name}\`.* TO '${db_user}'@'%';
FLUSH PRIVILEGES;
SQL
info "完成。"
