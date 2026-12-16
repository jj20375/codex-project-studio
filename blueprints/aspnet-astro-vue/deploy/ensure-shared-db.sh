#!/usr/bin/env bash
# 在主機上的共用資料庫（MariaDB、PostgreSQL 或 SQL Server，依 DB_ENGINE）建立本專案的資料庫與帳號，可重複執行。本檔為藍圖固定檔。
#
# 資料庫與帳號名稱來自 deploy/deploy.conf（DB_NAME、DB_USER），帳號只授權本專案的資料庫；
# 每次執行都把帳號密碼重設為 deploy/.env 的 DB_PASSWORD。管理者密碼（DB_ROOT_PASSWORD）只在這裡與備份／還原使用，不交給應用容器。
#
#   ./deploy/ensure-shared-db.sh                 共用資料庫必須已在執行
#   ./deploy/ensure-shared-db.sh --start-server  主機上還沒有時，用 deploy/shared-db/ 的 compose 檔啟動一個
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
uses_db || { info "這個專案不使用資料庫（DB_ENGINE=$(db_engine)），略過。"; exit 0; }
engine="$(db_engine)"
label="$(db_label)"
container="$(db_container_name)"
network="$(db_network_name)"
db_name="$(conf DB_NAME)"
db_user="$(conf DB_USER)"
db_password="$(envv DB_PASSWORD)"
[[ -n "$db_password" ]] || fail "deploy/.env 缺少 DB_PASSWORD。"
[[ -n "$(envv DB_ROOT_PASSWORD)" ]] || fail "deploy/.env 缺少 DB_ROOT_PASSWORD（共用 ${label} 的管理者密碼）。"
[[ "$db_name" =~ ^[a-z][a-z0-9_]*$ && "$db_user" =~ ^[a-z][a-z0-9_]*$ ]] || fail "deploy.conf 的 DB_NAME、DB_USER 須為 snake_case。"

if ! db_running; then
  if [[ "$start_server" != true ]]; then
    fail "找不到執行中的共用 ${label} container：${container}。主機上還沒有共用資料庫時，加 --start-shared-db（deploy.sh）或 --start-server（本腳本）建立一個。"
  fi
  data_root="$(envv DATA_ROOT)"
  [[ -n "$data_root" ]] || fail "啟動共用 ${label} 需要在 deploy/.env 設定 DATA_ROOT（資料庫檔案存放的主機資料夾）。"
  # MariaDB 沿用原本的 compose.yaml 與資料夾名稱；其他資料庫各有自己的 compose 檔（隨資料庫模組加入）。
  compose_file="${script_dir}/shared-db/compose.yaml"; data_dir="${data_root}/shared-mariadb"
  if [[ "$engine" != mariadb ]]; then
    compose_file="${script_dir}/shared-db/compose.${engine}.yaml"; data_dir="${data_root}/shared-${engine}"
  fi
  [[ -f "$compose_file" ]] || fail "找不到 ${compose_file#"${repo_root}/"}，無法啟動共用 ${label}。"
  mkdir -p "$data_dir" 2>/dev/null || fail "無法建立 ${data_dir}，請先執行：sudo mkdir -p ${data_root} && sudo chown \"\$USER\" ${data_root}"
  if [[ "$engine" == sqlserver ]]; then
    # SQL Server 容器以 uid 10001 執行，Linux 主機上的資料夾要先交給它，否則無法寫入資料檔。
    docker run --rm -v "${data_dir}:/data" alpine:3.20 chown 10001:0 /data || fail "無法設定 ${data_dir} 的擁有者。"
  fi
  info "啟動共用 ${label}（container ${container}，network ${network}）…"
  SHARED_DB_CONTAINER="$container" SHARED_DB_NETWORK="$network" SHARED_DB_DATA="$data_dir" \
    MARIADB_ROOT_PASSWORD="$(envv DB_ROOT_PASSWORD)" SHARED_DB_ROOT_PASSWORD="$(envv DB_ROOT_PASSWORD)" SHARED_DB_PORT="$(envv SHARED_DB_PORT)" \
    docker compose -f "$compose_file" -p "$container" up -d
fi

docker network inspect "$network" >/dev/null 2>&1 \
  || fail "找不到 network「${network}」。請確認 SHARED_DB_NETWORK 與共用 ${label} 所在的 network 相同。"

info "等待共用 ${label} 可連線…"
ready=0
# SQL Server 第一次啟動要初始化系統資料庫，等待時間較長。
for _ in $(seq 1 60); do
  if db_query "SELECT 1;" >/dev/null 2>&1; then ready=1; break; fi
  sleep 3
done
[[ "$ready" == 1 ]] || fail "無法以管理者帳號連線共用 ${label}（${container}），請確認 DB_ROOT_PASSWORD。"

info "建立 ${db_name} 與 ${db_user}（可重複執行）…"
# 成功時的輸出（例如 sqlcmd 的「Changed database context」）不顯示；失敗時 sqlcmd 把錯誤寫在標準輸出，所以要印出來
if ! ensure_output="$(db_ensure_project "$db_name" "$db_user" "$db_password" 2>&1)"; then
  printf '%s\n' "$ensure_output" >&2
  fail "在共用 ${label} 建立 ${db_name} 或 ${db_user} 失敗，請看上面的訊息。"
fi
info "完成。"
