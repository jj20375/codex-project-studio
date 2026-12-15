#!/usr/bin/env bash
# 備份本專案的資料庫（只有 deploy.conf 的 DB_NAME，共用 MariaDB 上其他專案的庫一律不碰）與 BACKUP_VOLUMES 列出的 volume。
# 輸出到專案根目錄的 backups/（不進版控，也不在 Docker volume 裡，刪掉 stack 不會連備份一起消失）。本檔為藍圖固定檔。
#
#   ./deploy/backup.sh                    用已部署的 deploy/.env
#   ./deploy/backup.sh --keep-days=14     保留天數，預設讀 BACKUP_KEEP_DAYS（7）
#
# 排程（Linux crontab 範例，每天 02:30）：30 2 * * * cd /srv/<專案> && ./deploy/backup.sh >> backups/backup.log 2>&1
set -euo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=deploy/compose-lib.sh
source "${script_dir}/compose-lib.sh"

keep_days=""
for arg in "$@"; do
  case "$arg" in
    --keep-days=*) keep_days="${arg#*=}" ;;
    *) fail "未知參數：$arg" ;;
  esac
done
[[ -f "$env_path" ]] || fail "找不到 deploy/.env，請先執行 ./deploy/deploy.sh --environment=<環境>。"
keep_days="${keep_days:-$(envv BACKUP_KEEP_DAYS)}"; keep_days="${keep_days:-7}"
[[ "$keep_days" =~ ^[0-9]+$ ]] || fail "保留天數須為數字。"

backup_root="${repo_root}/backups"
timestamp="$(date +%Y%m%d-%H%M%S)"
made=0

# ── 資料庫 ───────────────────────────────────────────────────
if uses_db; then
  db_name="$(conf DB_NAME)"
  db_running || fail "找不到執行中的共用 MariaDB（$(db_container_name)）。"
  # 登入失敗與「沒有資料庫」都必須讓腳本失敗：排程備份若在密碼失效後仍回報成功，會一直沒有備份卻沒人發現。
  exists="$(db_query "SELECT COUNT(*) FROM information_schema.schemata WHERE schema_name = '${db_name}';")" \
    || fail "無法以 root 登入共用 MariaDB，請確認 DB_ROOT_PASSWORD。"
  [[ "$exists" == "1" ]] || fail "共用 MariaDB 上沒有 ${db_name}，沒有東西可備份。"
  mkdir -p "${backup_root}/mariadb"
  out="${backup_root}/mariadb/${db_name}_${timestamp}.sql.gz"
  # 不加 --databases：dump 不帶 CREATE DATABASE／USE，還原時由指令指定目標資料庫，可還原到不同名稱或環境。
  if ! db_exec mariadb-dump -uroot --single-transaction --routines --triggers "$db_name" | gzip -c > "${out}.partial"; then
    rm -f "${out}.partial"
    fail "匯出 ${db_name} 失敗。"
  fi
  mv "${out}.partial" "$out"
  echo "[OK] 資料庫備份：${out}"
  made=$((made + 1))
fi

# ── volume ───────────────────────────────────────────────────
for volume in $(conf_list BACKUP_VOLUMES); do
  actual="$(volume_name "$volume")"
  if ! docker volume inspect "$actual" >/dev/null 2>&1; then
    warn "找不到 volume ${actual}（可能還沒部署過），略過。"
    continue
  fi
  mkdir -p "${backup_root}/volumes"
  out="${backup_root}/volumes/${volume}_${timestamp}.tar.gz"
  # 走臨時容器而不是主機直接 tar：容器內的程式以其他使用者寫檔，主機一般使用者可能沒有讀取權限。
  docker run --rm -v "${actual}:/data:ro" alpine:3.20 tar czf - -C /data . > "${out}.partial" || { rm -f "${out}.partial"; fail "備份 volume ${volume} 失敗。"; }
  mv "${out}.partial" "$out"
  echo "[OK] volume 備份：${out}"
  made=$((made + 1))
done

[[ "$made" -gt 0 ]] || fail "這個專案沒有資料庫也沒有設定 BACKUP_VOLUMES（deploy.conf 或 deploy/modules/*.conf），沒有東西可備份。"

# 清理放在備份都成功之後：避免舊備份刪了、新備份卻不完整。
find "$backup_root" -type f \( -name '*.sql.gz' -o -name '*.tar.gz' \) -mtime "+${keep_days}" -print -delete 2>/dev/null \
  | sed 's/^/[清理] 刪除逾期備份：/' || true
echo "==== 備份完成 ===="
