#!/usr/bin/env bash
# 還原 backup.sh 產生的備份。破壞性操作：會 DROP 並重建本專案的資料庫、清空 BACKUP_VOLUMES 列出的 volume，
# 預設要求輸入 yes 確認。本檔為藍圖固定檔。
#
#   ./deploy/restore.sh                        還原 backups/ 下最新的資料庫與各 volume 備份
#   ./deploy/restore.sh --db-file=<路徑>       指定資料庫備份（.sql 或 .sql.gz，例如從別台機器搬來的檔案）
#   ./deploy/restore.sh --skip-db              只還原 volume
#   ./deploy/restore.sh --skip-volumes         只還原資料庫
#   ./deploy/restore.sh --yes                  跳過確認
#   ./deploy/restore.sh --no-restart           還原後不把原本在跑的服務啟動回來（deploy.sh --restore-backup 使用）
set -euo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=deploy/compose-lib.sh
source "${script_dir}/compose-lib.sh"

db_file=""
skip_db=false
skip_volumes=false
assume_yes=false
restart=true
for arg in "$@"; do
  case "$arg" in
    --db-file=*) db_file="${arg#*=}" ;;
    --skip-db) skip_db=true ;;
    --skip-volumes) skip_volumes=true ;;
    --yes) assume_yes=true ;;
    --no-restart) restart=false ;;
    *) fail "未知參數：$arg" ;;
  esac
done
[[ -f "$env_path" ]] || fail "找不到 deploy/.env。"
backup_root="${repo_root}/backups"
# 資料庫名稱只取自 deploy.conf，不從備份檔名推得，避免檔名怪異時 DROP 到共用 MariaDB 上別的專案。
db_name="$(conf DB_NAME)"
db_user="$(conf DB_USER)"

uses_db || skip_db=true
if [[ "$skip_db" == false ]]; then
  if [[ -n "$db_file" ]]; then
    [[ -f "$db_file" ]] || fail "找不到 ${db_file}。"
  else
    db_file="$(ls -t "${backup_root}/mariadb/${db_name}_"*.sql* 2>/dev/null | head -1 || true)"
    [[ -n "$db_file" ]] || { echo "[提醒] backups/mariadb 沒有 ${db_name} 的備份，略過資料庫。"; skip_db=true; }
  fi
fi
volume_files=()
if [[ "$skip_volumes" == false ]]; then
  for volume in $(conf_list BACKUP_VOLUMES); do
    file="$(ls -t "${backup_root}/volumes/${volume}_"*.tar.gz 2>/dev/null | head -1 || true)"
    if [[ -n "$file" ]]; then volume_files+=("${volume}=${file}"); else echo "[提醒] 沒有 volume ${volume} 的備份，維持原狀。"; fi
  done
fi
[[ "$skip_db" == false || ${#volume_files[@]} -gt 0 ]] || fail "沒有任何可還原的備份。"

echo "準備還原："
[[ "$skip_db" == false ]] && echo "  資料庫：${db_file} → ${db_name}"
for entry in ${volume_files[@]+"${volume_files[@]}"}; do echo "  volume：${entry#*=} → $(volume_name "${entry%%=*}")"; done
echo "此操作會覆蓋上面列出的資料，無法復原成還原前的狀態（需要時請先執行 ./deploy/backup.sh）。"
if [[ "$assume_yes" == false ]]; then
  read -r -p "確定要繼續嗎？（輸入 yes 確認）：" confirm
  [[ "$confirm" == "yes" ]] || { echo "已取消。"; exit 0; }
fi

# 還原期間先停掉本專案的服務；不論成功或中途失敗，都把原本在跑的服務啟動回來。
running="$(dc ps --status running --services 2>/dev/null || true)"
restart_services() {
  if [[ "$restart" == true && -n "$running" ]]; then
    info "重新啟動：$(echo "$running" | tr '\n' ' ')"
    # shellcheck disable=SC2086
    dc start $running || true
  fi
}
trap restart_services EXIT
if [[ -n "$running" ]]; then
  # shellcheck disable=SC2086
  dc stop $running
fi

if [[ "$skip_db" == false ]]; then
  db_running || fail "找不到執行中的共用 MariaDB（$(db_container_name)）。"
  info "重建 ${db_name}…"
  db_exec mariadb -uroot -e "DROP DATABASE IF EXISTS \`${db_name}\`; CREATE DATABASE \`${db_name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"
  if [[ "$db_file" == *.gz ]]; then gzip -dc "$db_file" | db_exec mariadb -uroot "$db_name"; else db_exec mariadb -uroot "$db_name" < "$db_file"; fi
  # 授權不在 dump 裡；從別台機器搬來的備份，這台的帳號未必有這個庫的權限，一律補授權。
  db_exec mariadb -uroot -e "GRANT ALL PRIVILEGES ON \`${db_name}\`.* TO '${db_user}'@'%'; FLUSH PRIVILEGES;"
  echo "[OK] ${db_name} 還原完成。"
fi

for entry in ${volume_files[@]+"${volume_files[@]}"}; do
  actual="$(volume_name "${entry%%=*}")"
  # volume 須由 compose 建立（帶 compose 標籤），否則之後啟動時 compose 會警告不是它建立的。
  docker volume inspect "$actual" >/dev/null 2>&1 || dc up --no-start >/dev/null
  info "還原 volume ${actual}…"
  docker run --rm -i -v "${actual}:/data" alpine:3.20 sh -c 'find /data -mindepth 1 -delete && tar xzf - -C /data' < "${entry#*=}"
  echo "[OK] ${actual} 還原完成。"
done

echo "==== 還原完成 ===="
