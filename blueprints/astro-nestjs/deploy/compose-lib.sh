#!/usr/bin/env bash
# deploy/*.sh 的共用函式庫，由其他腳本 source，不直接執行。本檔為藍圖固定檔，專案差異寫在 deploy/deploy.conf。
#
# 所有腳本都透過 dc() 呼叫 docker compose，確保一律帶上 deploy/compose.yaml、deploy/deploy.conf 與 deploy/.env；
# 漏帶任何一個時 compose 會用錯的映像標籤或連不到資料庫，錯誤訊息卻看不出原因。

lib_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(cd "${lib_dir}/.." && pwd)"
conf_path="${repo_root}/deploy/deploy.conf"
env_path="${repo_root}/deploy/.env"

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

# 產生 48 個十六進位字元的隨機字串，可直接當密碼或金鑰（不含 ; $ 引號等會讓連線字串或 compose 出錯的字元）。
random_secret() {
  if command -v openssl >/dev/null 2>&1; then openssl rand -hex 24; else LC_ALL=C tr -dc 'a-f0-9' < /dev/urandom | head -c 48; fi
}

# compose 指令：檔案路徑以 repo 根目錄為準，呼叫端不必先 cd。
dc() {
  [[ -f "$env_path" ]] || fail "找不到 deploy/.env，請先執行 ./deploy/deploy.sh --environment=<環境>。"
  docker compose -f "${repo_root}/deploy/compose.yaml" --project-directory "$repo_root" \
    --env-file "$conf_path" --env-file "$env_path" "$@"
}

require_docker() {
  docker info >/dev/null 2>&1 || fail "Docker 沒有在執行，或目前使用者沒有權限（Linux 需加入 docker 群組）。"
}

# 映像標籤：deploy/.env 的 IMAGE_TAG，未設定時為 latest。
image_tag() { local tag; tag="$(envv IMAGE_TAG)"; echo "${tag:-latest}"; }

# 自建映像清單，一行一個「Dockerfile 路徑=映像名稱」。
app_images() { local item; for item in $(conf APP_IMAGES); do echo "$item"; done; }

# 建置所有自建映像。用法：build_images <tag> <對外路徑前綴> [platform]
# 不用 docker compose build：專案路徑含中文時，compose 的 BuildKit session 會把路徑放進 HTTP 標頭而失敗。
# --provenance=false／--sbom=false：預設附掛的 attestation 會讓 docker save 產出 manifest list，離線載入時行為不一致。
build_images() {
  local tag="$1" base_path="$2" platform="${3:-}" item
  local -a platform_args=()
  [[ -n "$platform" ]] && platform_args=(--platform "$platform")
  while IFS= read -r item; do
    [[ -z "$item" ]] && continue
    info "建置 ${item##*=}:${tag}${platform:+（${platform}）}…"
    # macOS 內建 bash 3.2 在 set -u 下展開空陣列會報 unbound variable，所以用 ${arr[@]+...} 的寫法。
    DOCKER_BUILDKIT=1 docker buildx build ${platform_args[@]+"${platform_args[@]}"} \
      --provenance=false --sbom=false --load \
      --build-arg "OUTER_BASE_PATH=${base_path}" \
      -f "${repo_root}/${item%%=*}" -t "${item##*=}:${tag}" "$repo_root" || return 1
  done < <(app_images)
}

# 是否使用共用 MariaDB。
uses_db() { [[ "$(conf DB_ENGINE)" == "mariadb" ]]; }

# 共用 MariaDB 的 container 名稱與 network 名稱（deploy/.env 設定，預設 mariadb／mariadb-network）。
db_container_name() { local name; name="$(envv SHARED_DB_CONTAINER)"; echo "${name:-mariadb}"; }
db_network_name() { local name; name="$(envv SHARED_DB_NETWORK)"; echo "${name:-mariadb-network}"; }
db_running() { docker ps --format '{{.Names}}' | grep -qx "$(db_container_name)"; }

# 以 root 在共用 MariaDB 執行指令：db_exec <指令...>。
# 密碼以「-e MYSQL_PWD」不帶值的形式從環境變數傳入，不出現在主機的處理程序參數裡。
db_exec() {
  MYSQL_PWD="$(envv DB_ROOT_PASSWORD)" docker exec -i -e MYSQL_PWD "$(db_container_name)" "$@"
}
db_query() { db_exec mariadb -uroot -N -B -e "$1" "${2:-}"; }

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
