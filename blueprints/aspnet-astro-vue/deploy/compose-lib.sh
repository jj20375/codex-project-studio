#!/usr/bin/env bash
# deploy/*.sh 的共用函式庫，由其他腳本 source，不直接執行。本檔為藍圖固定檔，專案差異寫在 deploy/deploy.conf。
#
# 所有腳本都透過 dc() 呼叫 docker compose，確保一律帶上 deploy/compose.yaml、deploy/deploy.conf 與 deploy/.env；
# 漏帶任何一個時 compose 會用錯的映像標籤或連不到資料庫，錯誤訊息卻看不出原因。
#
# 勾選的能力（例如受控附件的檔案服務）把自己的部署設定放在 deploy/modules/，基礎腳本與 deploy.conf 不必修改：
#   <名稱>.conf          追加 APP_IMAGES、BASE_IMAGES、BACKUP_VOLUMES，同時當作 compose 的 env-file
#   <名稱>.compose.yaml  與 deploy/compose.yaml 合併（新增服務、volume，或替既有服務補環境變數）
#   <名稱>.env.example   這個能力需要的環境設定；deploy.sh 會把 deploy/.env.<環境> 還沒有的 key 補進去

lib_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(cd "${lib_dir}/.." && pwd)"
conf_path="${repo_root}/deploy/deploy.conf"
env_path="${repo_root}/deploy/.env"
modules_dir="${repo_root}/deploy/modules"

# 讀取 .env 格式檔案裡某個 key 的值：取最後一次出現、允許值內含 = 號、去掉成對的引號與 Windows 換行。
# 用法：env_value <KEY> <檔案>；檔案不存在或沒有這個 key 時輸出空字串。
env_value() {
  local key="$1" file="$2" value
  [[ -f "$file" ]] || return 0
  value="$(grep -E "^[[:space:]]*${key}=" "$file" 2>/dev/null | tail -1 | cut -d= -f2- | tr -d '\r' || true)"
  value="${value#"${value%%[![:space:]]*}"}"
  value="${value%"${value##*[![:space:]]}"}"
  if [[ "$value" =~ ^\"(.*)\"$ || "$value" =~ ^\'(.*)\'$ ]]; then value="${BASH_REMATCH[1]}"; fi
  printf '%s' "$value"
}

# 專案設定（deploy/deploy.conf，進版控）與環境設定（deploy/.env，不進版控）。
conf() { env_value "$1" "$conf_path"; }
envv() { env_value "$1" "$env_path"; }

fail() { echo "[錯誤] $*" >&2; exit 1; }
info() { echo "[INFO] $*"; }
warn() { echo "[警告] $*" >&2; }

# 模組設定檔，依檔名排序輸出完整路徑。用法：module_files <結尾，例如 .conf>
module_files() {
  local suffix="$1" file
  for file in "${modules_dir}"/*"${suffix}"; do
    [[ -f "$file" ]] && echo "$file"
  done
  return 0
}

# 清單型設定：deploy.conf 的值加上各模組 .conf 的值，以單一空白分隔。用法：conf_list <KEY>
conf_list() {
  local key="$1" file values
  local -a items=()
  values="$(conf "$key")"
  while IFS= read -r file; do values="${values} $(env_value "$key" "$file")"; done < <(module_files .conf)
  read -r -a items <<< "$values"
  echo "${items[*]-}"
}

# 產生 48 個十六進位字元的隨機字串，可直接當密碼或金鑰（不含 ; $ 引號等會讓連線字串或 compose 出錯的字元）。
random_secret() {
  if command -v openssl >/dev/null 2>&1; then openssl rand -hex 24; else LC_ALL=C tr -dc 'a-f0-9' < /dev/urandom | head -c 48; fi
}

# compose 指令：檔案路徑以 repo 根目錄為準，呼叫端不必先 cd。
dc() {
  [[ -f "$env_path" ]] || fail "找不到 deploy/.env，請先執行 ./deploy/deploy.sh --environment=<環境>。"
  local file
  local -a files=(-f "${repo_root}/deploy/compose.yaml") envs=(--env-file "$conf_path")
  while IFS= read -r file; do files+=(-f "$file"); done < <(module_files .compose.yaml)
  while IFS= read -r file; do envs+=(--env-file "$file"); done < <(module_files .conf)
  # 共用資料庫的名稱在 deploy/.env 可留空（用資料庫模組的預設名稱），以環境變數帶入；環境變數的優先順序高於 env-file。
  SHARED_DB_CONTAINER="$(db_container_name)" SHARED_DB_NETWORK="$(db_network_name)" \
    docker compose "${files[@]}" --project-directory "$repo_root" "${envs[@]}" --env-file "$env_path" "$@"
}

# 把各模組 .env.example 裡、環境設定檔還沒有的 key 補進去；本專案自己的密碼與金鑰（*PASSWORD、*SECRET、*_KEY 且值為 change-me）直接產生隨機值。
# 用法：merge_module_env <環境設定檔>；輸出補上的 key（以空白分隔），沒有補任何東西時輸出空字串。
merge_module_env() {
  local profile="$1" file line key added="" header
  while IFS= read -r file; do
    header=false
    while IFS= read -r line; do
      [[ "$line" =~ ^([A-Z][A-Z0-9_]*)= ]] || continue
      key="${BASH_REMATCH[1]}"
      grep -qE "^[[:space:]]*${key}=" "$profile" && continue
      if [[ "$line" =~ ^[A-Z0-9_]+=change-me && "$key" =~ (PASSWORD|SECRET|_KEY)$ ]]; then line="${key}=$(random_secret)"; fi
      if [[ "$header" == false ]]; then
        printf '\n# 由 deploy/modules/%s 補上（說明見該檔）\n' "$(basename "$file")" >> "$profile"
        header=true
      fi
      echo "$line" >> "$profile"
      added="${added:+${added} }${key}"
    done < <(tr -d '\r' < "$file")
  done < <(module_files .env.example)
  echo "$added"
}

require_docker() {
  docker info >/dev/null 2>&1 || fail "Docker 沒有在執行，或目前使用者沒有權限（Linux 需加入 docker 群組）。"
}

# 映像標籤：deploy/.env 的 IMAGE_TAG，未設定時為 latest。
image_tag() { local tag; tag="$(envv IMAGE_TAG)"; echo "${tag:-latest}"; }

# 自建映像清單，一行一個「Dockerfile 路徑=映像名稱」。
app_images() { local item; for item in $(conf_list APP_IMAGES); do echo "$item"; done; }

# 建置所有自建映像。用法：build_images <tag> <對外路徑前綴> [platform] [公開網站對外網址]
# 公開網站對外網址（PUBLIC_SITE_URL，公開網站能力的 canonical 與 sitemap 使用）有值時才傳給建置。
# 不用 docker compose build：專案路徑含中文時，compose 的 BuildKit session 會把路徑放進 HTTP 標頭而失敗。
# --provenance=false／--sbom=false：預設附掛的 attestation 會讓 docker save 產出 manifest list，離線載入時行為不一致。
build_images() {
  local tag="$1" base_path="$2" platform="${3:-}" site_url="${4:-}" item
  local -a platform_args=() site_args=()
  [[ -n "$platform" ]] && platform_args=(--platform "$platform")
  [[ -n "$site_url" ]] && site_args=(--build-arg "PUBLIC_SITE_URL=${site_url}")
  while IFS= read -r item; do
    [[ -z "$item" ]] && continue
    info "建置 ${item##*=}:${tag}${platform:+（${platform}）}…"
    # macOS 內建 bash 3.2 在 set -u 下展開空陣列會報 unbound variable，所以用 ${arr[@]+...} 的寫法。
    DOCKER_BUILDKIT=1 docker buildx build ${platform_args[@]+"${platform_args[@]}"} \
      --provenance=false --sbom=false --load \
      --build-arg "OUTER_BASE_PATH=${base_path}" ${site_args[@]+"${site_args[@]}"} \
      -f "${repo_root}/${item%%=*}" -t "${item##*=}:${tag}" "$repo_root" || return 1
  done < <(app_images)
}

# ── 共用資料庫 ───────────────────────────────────────────────
# 資料庫種類 DB_ENGINE：mariadb、postgresql、sqlserver 或 none。建案時選的資料庫把它寫在 deploy/modules/db-*.conf
# （連同預設的 container 與 network 名稱）；沒有資料庫模組的專案在 deploy.conf 設定。模組的值優先。

# 設定值：各模組 .conf 中最後一個非空的值，沒有時用 deploy.conf。用法：conf_value <KEY>
conf_value() {
  local key="$1" file value result
  result="$(conf "$key")"
  while IFS= read -r file; do
    value="$(env_value "$key" "$file")"
    [[ -n "$value" ]] && result="$value"
  done < <(module_files .conf)
  printf '%s' "$result"
}

db_engine() { local engine; engine="$(conf_value DB_ENGINE)"; echo "${engine:-none}"; }
# 是否使用共用資料庫。
uses_db() { case "$(db_engine)" in mariadb|postgresql|sqlserver) return 0 ;; *) return 1 ;; esac; }
# 資料庫的顯示名稱，用在訊息。
db_label() { case "$(db_engine)" in postgresql) echo "PostgreSQL" ;; sqlserver) echo "SQL Server" ;; *) echo "MariaDB" ;; esac; }

# 共用資料庫的 container 名稱與 network 名稱：deploy/.env 有設定就用它，否則用資料庫模組的預設名稱。
db_container_name() {
  local name; name="$(envv SHARED_DB_CONTAINER)"; [[ -n "$name" ]] || name="$(conf_value SHARED_DB_DEFAULT_CONTAINER)"
  echo "${name:-shared-mariadb}"
}
db_network_name() {
  local name; name="$(envv SHARED_DB_NETWORK)"; [[ -n "$name" ]] || name="$(conf_value SHARED_DB_DEFAULT_NETWORK)"
  echo "${name:-shared-db}"
}
db_running() { docker ps --format '{{.Names}}' | grep -qx "$(db_container_name)"; }

# 以管理者帳號（MariaDB root、PostgreSQL postgres、SQL Server sa）在共用資料庫執行指令：db_exec <指令...>。
# 密碼以「-e 變數名」不帶值的形式從環境變數傳入，不出現在主機的處理程序參數裡。
db_exec() {
  local password; password="$(envv DB_ROOT_PASSWORD)"
  case "$(db_engine)" in
    postgresql) PGPASSWORD="$password" docker exec -i -e PGPASSWORD "$(db_container_name)" "$@" ;;
    sqlserver) SQLCMDPASSWORD="$password" docker exec -i -e SQLCMDPASSWORD "$(db_container_name)" "$@" ;;
    *) MYSQL_PWD="$password" docker exec -i -e MYSQL_PWD "$(db_container_name)" "$@" ;;
  esac
}

# SQL Server 容器內的 sqlcmd（mssql-tools18；-C 信任容器的自簽憑證，-b 讓錯誤回傳非 0）。
sqlcmd_path=/opt/mssql-tools18/bin/sqlcmd

# 執行一句查詢並輸出結果（不含欄名，每列一行）：db_query <SQL> [資料庫]。
db_query() {
  case "$(db_engine)" in
    postgresql) db_exec psql -U postgres -X -tA -v ON_ERROR_STOP=1 -d "${2:-postgres}" -c "$1" ;;
    sqlserver) db_exec "$sqlcmd_path" -C -b -S localhost -U sa -d "${2:-master}" -h -1 -W -Q "SET NOCOUNT ON; $1" | tr -d '\r' ;;
    *) db_exec mariadb -uroot -N -B -e "$1" ${2:+"$2"} ;;
  esac
}

# 從標準輸入執行一段 SQL：db_script [資料庫]。
db_script() {
  case "$(db_engine)" in
    postgresql) db_exec psql -U postgres -X -q -v ON_ERROR_STOP=1 -d "${1:-postgres}" ;;
    sqlserver) db_exec "$sqlcmd_path" -C -b -S localhost -U sa -d "${1:-master}" ;;
    *) db_exec mariadb -uroot ${1:+"$1"} ;;
  esac
}

# 資料庫是否存在：輸出 1 或 0；無法以管理者登入時回傳非 0。用法：db_exists <資料庫>
db_exists() {
  case "$(db_engine)" in
    postgresql) db_query "SELECT COUNT(*) FROM pg_database WHERE datname = '$1';" ;;
    sqlserver) db_query "SELECT COUNT(*) FROM sys.databases WHERE name = N'$1';" ;;
    *) db_query "SELECT COUNT(*) FROM information_schema.schemata WHERE schema_name = '$1';" ;;
  esac
}

# 資料表是否存在（EF Core 的 migration 紀錄表）：輸出 1 或 0。用法：db_table_exists <資料庫> <資料表>
db_table_exists() {
  case "$(db_engine)" in
    postgresql) db_query "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name = '$2';" "$1" ;;
    sqlserver) db_query "SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = N'$2';" "$1" ;;
    *) db_query "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = '$1' AND table_name = '$2';" ;;
  esac
}

# 資料庫中最新的 migration 代號；沒有時輸出空字串。用法：db_latest_migration <資料庫> <紀錄表>
db_latest_migration() {
  case "$(db_engine)" in
    postgresql) db_query "SELECT COALESCE(MAX(\"MigrationId\"), '') FROM \"$2\";" "$1" ;;
    sqlserver) db_query "SELECT COALESCE(MAX(MigrationId), '') FROM [$2];" "$1" ;;
    *) db_query "SELECT COALESCE(MAX(MigrationId), '') FROM \`$2\`;" "$1" ;;
  esac
}

# 建立本專案的資料庫與帳號（可重複執行），每次都把帳號密碼重設為 DB_PASSWORD，並確保帳號擁有這個資料庫的全部權限。
# 名稱已由呼叫端檢查為 snake_case；密碼以 SQL 字串傳入，deploy.sh 已擋下含引號與反斜線的密碼。用法：db_ensure_project <資料庫> <帳號> <密碼>
db_ensure_project() {
  local name="$1" user="$2" password="$3"
  case "$(db_engine)" in
    postgresql)
      db_script <<SQL
DO \$\$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = '${user}') THEN CREATE ROLE "${user}" LOGIN PASSWORD '${password}';
  ELSE ALTER ROLE "${user}" WITH LOGIN PASSWORD '${password}'; END IF;
END \$\$;
SELECT 'CREATE DATABASE "${name}" OWNER "${user}" ENCODING ''UTF8'' TEMPLATE template0'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = '${name}')\gexec
ALTER DATABASE "${name}" OWNER TO "${user}";
REVOKE ALL ON DATABASE "${name}" FROM PUBLIC;
SQL
      ;;
    sqlserver)
      # 登入帳號關閉密碼原則檢查：DB_PASSWORD 由部署腳本產生的十六進位亂數不一定含大寫與符號；sa 密碼仍須符合複雜度。
      db_script <<SQL
IF DB_ID(N'${name}') IS NULL CREATE DATABASE [${name}] COLLATE Chinese_Taiwan_Stroke_90_CI_AS_SC;
GO
IF SUSER_ID(N'${user}') IS NULL CREATE LOGIN [${user}] WITH PASSWORD = N'${password}', CHECK_POLICY = OFF, DEFAULT_DATABASE = [${name}];
ELSE ALTER LOGIN [${user}] WITH PASSWORD = N'${password}', CHECK_POLICY = OFF;
GO
USE [${name}];
IF USER_ID(N'${user}') IS NULL CREATE USER [${user}] FOR LOGIN [${user}];
ELSE ALTER USER [${user}] WITH LOGIN = [${user}];
ALTER ROLE db_owner ADD MEMBER [${user}];
GO
SQL
      ;;
    *)
      db_script <<SQL
CREATE DATABASE IF NOT EXISTS \`${name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS '${user}'@'%' IDENTIFIED BY '${password}';
ALTER USER '${user}'@'%' IDENTIFIED BY '${password}';
GRANT ALL PRIVILEGES ON \`${name}\`.* TO '${user}'@'%';
FLUSH PRIVILEGES;
SQL
      ;;
  esac
}

# 備份檔所在的資料夾名稱與副檔名：MariaDB、PostgreSQL 為 SQL 文字（.sql.gz），SQL Server 為 BACKUP DATABASE 的 .bak.gz。
db_backup_dir() { db_engine; }
db_backup_suffix() { [[ "$(db_engine)" == sqlserver ]] && echo ".bak.gz" || echo ".sql.gz"; }

# 匯出資料庫並以 gzip 寫到標準輸出：db_dump <資料庫>
# 不帶 CREATE DATABASE 與帳號授權：還原時由指令指定目標資料庫，可還原到不同名稱或環境。
db_dump() {
  local name="$1" inside
  case "$(db_engine)" in
    postgresql) db_exec pg_dump -U postgres --no-owner --no-privileges "$name" | gzip -c ;;
    sqlserver)
      # BACKUP DATABASE 只能寫到容器內的檔案：寫完以 docker cp 取出後刪除，COPY_ONLY 不影響主機既有的備份鏈。
      inside="/var/opt/mssql/backup/${name}_$$.bak"
      docker exec "$(db_container_name)" mkdir -p /var/opt/mssql/backup || return 1
      db_query "BACKUP DATABASE [${name}] TO DISK = N'${inside}' WITH COPY_ONLY, INIT, FORMAT;" >/dev/null || return 1
      docker cp "$(db_container_name):${inside}" - | tar -xOf - | gzip -c
      local status=$?
      docker exec "$(db_container_name)" rm -f "$inside"
      return "$status"
      ;;
    *) db_exec mariadb-dump -uroot --single-transaction --routines --triggers "$name" | gzip -c ;;
  esac
}

# 以備份檔重建資料庫（先刪除再建立），再把擁有權或權限交給本專案帳號：db_restore <備份檔> <資料庫> <帳號>
db_restore() {
  local file="$1" name="$2" user="$3" reader=cat inside
  [[ "$file" == *.gz ]] && reader="gzip -dc"
  case "$(db_engine)" in
    postgresql)
      db_query "DROP DATABASE IF EXISTS \"${name}\" WITH (FORCE);" >/dev/null || return 1
      db_query "CREATE DATABASE \"${name}\" OWNER \"${user}\" ENCODING 'UTF8' TEMPLATE template0;" >/dev/null || return 1
      # 以本專案帳號匯入，資料表的擁有者就是它；dump 以 --no-owner 產生，不會改回其他帳號。
      $reader "$file" | PGPASSWORD="$(envv DB_PASSWORD)" docker exec -i -e PGPASSWORD "$(db_container_name)" psql -X -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -U "$user" -d "$name" >/dev/null
      ;;
    sqlserver)
      inside="/var/opt/mssql/backup/restore_$$.bak"
      docker exec "$(db_container_name)" mkdir -p /var/opt/mssql/backup || return 1
      $reader "$file" | docker exec -i "$(db_container_name)" sh -c "cat > '${inside}'" || return 1
      # 備份內的邏輯檔名可能來自別台主機，依 FILELISTONLY 的結果搬到這台的預設資料夾。
      local moves logical type
      moves=""
      while IFS='|' read -r logical type; do
        [[ -z "$logical" ]] && continue
        if [[ "$type" == "L" ]]; then moves="${moves}, MOVE N'${logical}' TO N'/var/opt/mssql/data/${name}_log.ldf'"
        else moves="${moves}, MOVE N'${logical}' TO N'/var/opt/mssql/data/${name}.mdf'"; fi
      done < <(db_exec "$sqlcmd_path" -C -b -S localhost -U sa -h -1 -W -s '|' -Q "SET NOCOUNT ON; RESTORE FILELISTONLY FROM DISK = N'${inside}';" | tr -d '\r' | cut -d'|' -f1,3)
      db_script <<SQL
IF DB_ID(N'${name}') IS NOT NULL ALTER DATABASE [${name}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE;
GO
RESTORE DATABASE [${name}] FROM DISK = N'${inside}' WITH REPLACE${moves};
GO
ALTER DATABASE [${name}] SET MULTI_USER;
GO
SQL
      local status=$?
      docker exec "$(db_container_name)" rm -f "$inside"
      [[ "$status" == 0 ]] || return "$status"
      # 資料庫使用者以 SID 對應登入帳號；從別台主機搬來的備份 SID 不同，重新對應到這台的登入帳號。
      db_script "$name" <<SQL
IF USER_ID(N'${user}') IS NULL CREATE USER [${user}] FOR LOGIN [${user}];
ELSE ALTER USER [${user}] WITH LOGIN = [${user}];
ALTER ROLE db_owner ADD MEMBER [${user}];
GO
SQL
      ;;
    *)
      db_exec mariadb -uroot -e "DROP DATABASE IF EXISTS \`${name}\`; CREATE DATABASE \`${name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;" || return 1
      $reader "$file" | db_exec mariadb -uroot "$name" || return 1
      # 授權不在 dump 裡；從別台機器搬來的備份，這台的帳號未必有這個庫的權限，一律補授權。
      db_exec mariadb -uroot -e "GRANT ALL PRIVILEGES ON \`${name}\`.* TO '${user}'@'%'; FLUSH PRIVILEGES;"
      ;;
  esac
}

# 本專案 compose volume 的實際名稱（compose 會加上專案名稱前綴）。用法：volume_name <compose 內的 volume 名稱>
volume_name() { echo "$(conf PROJECT)_$1"; }

# 在 HEALTH_SERVICE 容器內以 wget 檢查 HEALTH_URL，回應需包含 HEALTH_EXPECT；最多等 timeout 秒。
wait_healthy() {
  local timeout="${1:-150}" service url expect body waited=0
  service="$(conf HEALTH_SERVICE)"; url="$(conf HEALTH_URL)"; expect="$(conf HEALTH_EXPECT)"
  while (( waited < timeout )); do
    if body="$(dc exec -T "$service" wget -qO- "$url" 2>/dev/null)" && [[ -z "$expect" || "$body" == *"$expect"* ]]; then
      return 0
    fi
    sleep 3; waited=$((waited + 3))
  done
  return 1
}
