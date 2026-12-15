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
