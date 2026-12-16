#!/usr/bin/env bash
# 一支指令部署到任何環境。環境差異全部放在 deploy/.env.<環境>，專案差異放在 deploy/deploy.conf，腳本本身不分環境。
# 本檔為藍圖固定檔；Windows 主機用同名的 deploy.ps1，參數相同。
#
#   ./deploy/deploy.sh --environment=development   本機建置映像並啟動（Mac／Linux 開發機）
#   ./deploy/deploy.sh --environment=demo          載入打包好的映像（DEPLOY_MODE=offline 時）
#   ./deploy/deploy.sh --environment=production
#
# 選項：
#   --build / --offline        覆寫 .env 的 DEPLOY_MODE（build＝本機建置；offline＝docker load 映像 tar）
#   --image-tar=<路徑>         指定映像 tar；預設取 deploy/dist/ 最新的 <專案代號>-images-*.tar.gz
#   --skip-image-load          映像已載入過，跳過 docker load（例如回退到先前載入的版本）
#   --image-tag=<標籤>         這次部署使用的映像標籤，覆寫 IMAGE_TAG（回退時指定上一版的標籤）
#   --migrate                  啟動前套用資料庫 migration（資料庫 schema 落後時腳本會要求加上）
#   --bootstrap                全新資料庫：套用 migration 並以 BOOTSTRAP_ADMIN_EMAIL／PASSWORD 建立第一個管理員
#   --restore-backup           啟動前先還原 backups/ 下最新一組備份（只在新機器首次移轉資料時用）
#   --start-shared-db          主機上還沒有共用資料庫時，用 deploy/shared-db/ 的 compose 檔啟動一個
#
# --migrate、--bootstrap 以一次性容器執行，執行完就結束，不會留在服務設定裡讓每次重啟都再跑一次。
set -euo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=deploy/compose-lib.sh
source "${script_dir}/compose-lib.sh"

environment=""
mode_override=""
image_tar=""
tag_override=""
skip_image_load=false
migrate=false
bootstrap=false
restore_backup=false
start_shared_db=false

for arg in "$@"; do
  case "$arg" in
    --environment=development|--environment=demo|--environment=production) environment="${arg#*=}" ;;
    --environment=*) fail "--environment 只接受 development、demo、production。" ;;
    --build) mode_override=build ;;
    --offline) mode_override=offline ;;
    --image-tar=*) image_tar="${arg#*=}" ;;
    --image-tag=*) tag_override="${arg#*=}" ;;
    --skip-image-load) skip_image_load=true ;;
    --migrate) migrate=true ;;
    --bootstrap) bootstrap=true; migrate=true ;;
    --restore-backup) restore_backup=true ;;
    --start-shared-db) start_shared_db=true ;;
    -h|--help) sed -n '2,20p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) fail "未知參數：$arg（--help 查看用法）" ;;
  esac
done

require_docker
[[ -f "$conf_path" ]] || fail "找不到 deploy/deploy.conf。"
project="$(conf PROJECT)"

# ── 選定環境設定檔 ───────────────────────────────────────────
if [[ -n "$environment" ]]; then
  profile_path="${repo_root}/deploy/.env.${environment}"
  if [[ ! -f "$profile_path" ]]; then
    [[ -f "${profile_path}.example" ]] || fail "找不到 deploy/.env.${environment}.example。"
    # 本專案自己的密碼與金鑰（DB_PASSWORD、*_KEY、*_SECRET）直接產生隨機值；共用資料庫的管理者密碼必須與主機上既有的一致，留給人填。
    while IFS= read -r line; do
      key="${line%%=*}"
      if [[ "$line" =~ ^[A-Z0-9_]+=change-me && "$key" != DB_ROOT_PASSWORD && "$key" =~ (PASSWORD|SECRET|_KEY)$ ]]; then
        echo "${key}=$(random_secret)"
      else
        echo "$line"
      fi
    done < <(tr -d '\r' < "${profile_path}.example") > "$profile_path"
    merge_module_env "$profile_path" >/dev/null
    chmod 600 "$profile_path"
    echo "[OK] 已建立 deploy/.env.${environment}，本專案的密碼與金鑰已自動產生隨機值。"
    if uses_db; then
      echo "[中止] 請確認 DB_ROOT_PASSWORD（共用 $(db_label) 的管理者密碼）、WEB_PORT 與其他設定，再重新執行同一個指令。"
    else
      echo "[中止] 請確認 WEB_PORT 與其他設定，再重新執行同一個指令。"
    fi
    exit 1
  fi
  # 勾選能力後才加入的模組設定（例如升級後多了檔案服務）補進既有的環境設定檔
  added_keys="$(merge_module_env "$profile_path")"
  [[ -n "$added_keys" ]] && info "已在 deploy/.env.${environment} 補上模組需要的設定：${added_keys}"
  # 每次部署都會覆寫 deploy/.env；檔頭註明來源，避免有人直接改 deploy/.env 後被下次部署蓋掉。
  {
    echo "# 由 deploy/deploy.sh 從 deploy/.env.${environment} 複製產生；要改設定請改 deploy/.env.${environment}。"
    echo "DEPLOY_ENVIRONMENT=${environment}"
    tr -d '\r' < "$profile_path"
    echo
  } > "$env_path"
  chmod 600 "$env_path"
  info "部署環境：${environment}"
elif [[ -f "$env_path" ]]; then
  environment="$(envv DEPLOY_ENVIRONMENT)"
  info "未指定 --environment，沿用現有 deploy/.env（${environment:-未知環境}）。"
else
  fail "請指定 --environment=development|demo|production。"
fi
# 回退時指定的標籤寫進 deploy/.env，之後 dc.sh、備份與重啟都用同一版映像。
[[ -n "$tag_override" ]] && echo "IMAGE_TAG=${tag_override}" >> "$env_path"

# ── 檢查設定 ─────────────────────────────────────────────────
placeholders="$(grep -v '^[[:space:]]*#' "$env_path" | grep -i 'change-me' | cut -d= -f1 || true)"
if [[ -n "$placeholders" ]]; then
  warn "這些設定還是範本預設值（change-me）："
  echo "$placeholders" | sed 's/^/  /' >&2
  # 開發機允許帶著範本值試跑；demo／正式機的密碼與金鑰必須換掉。
  [[ "$environment" == "development" ]] || fail "${environment:-此} 環境不可使用範本預設值，請修改 deploy/.env.${environment} 後重新執行。"
fi

if uses_db; then
  for key in DB_PASSWORD DB_ROOT_PASSWORD; do
    [[ -n "$(envv "$key")" ]] || fail "deploy/.env.${environment} 缺少 ${key}。"
  done
  # 連線字串以 ; 分隔、compose 會展開 $，這些字元出現在密碼裡會在執行期才以難懂的方式失敗。
  for key in DB_PASSWORD DB_ROOT_PASSWORD; do
    [[ "$(envv "$key")" != *[\;\$\'\"\\\`]* ]] || fail "${key} 不可包含 ; \$ ' \" \\ \` 等字元（建議用 openssl rand -hex 24 產生）。"
  done
  # SQL Server 的 sa 密碼須符合複雜度原則，否則容器啟動失敗或無法登入，錯誤訊息只出現在容器紀錄裡。
  if [[ "$(db_engine)" == sqlserver ]]; then
    root_password="$(envv DB_ROOT_PASSWORD)"
    classes=0
    [[ "$root_password" =~ [A-Z] ]] && classes=$((classes + 1))
    [[ "$root_password" =~ [a-z] ]] && classes=$((classes + 1))
    [[ "$root_password" =~ [0-9] ]] && classes=$((classes + 1))
    [[ "$root_password" =~ [^A-Za-z0-9] ]] && classes=$((classes + 1))
    # 開發機也不能用範本值 change-me：sa 密碼不符合複雜度時共用 SQL Server 根本無法啟動。
    [[ ${#root_password} -ge 8 && "$classes" -ge 3 ]] \
      || fail "DB_ROOT_PASSWORD（SQL Server 的 sa 密碼）須至少 8 字，且包含大寫、小寫、數字、符號其中三種。"
  fi
fi

# nginx 的 set_real_ip_from 只接受單一位址或 CIDR；格式錯誤時 web 起不來，只看得到健康檢查逾時。
trusted_proxy="$(envv TRUSTED_PROXY_CIDR)"
if [[ -n "$trusted_proxy" && ! "$trusted_proxy" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}(/[0-9]{1,2})?$ ]]; then
  fail "TRUSTED_PROXY_CIDR 只能填一個 IPv4 位址或 CIDR（例如 192.168.1.10/32），目前是：${trusted_proxy}"
fi
web_bind="$(envv WEB_BIND)"; web_bind="${web_bind:-127.0.0.1}"
if [[ -n "$trusted_proxy" && "$trusted_proxy" != "127.0.0.1/32" && "$web_bind" != "127.0.0.1" ]]; then
  warn "TRUSTED_PROXY_CIDR=${trusted_proxy} 但 WEB_BIND=${web_bind}：能直接連到這個 port 的人可以偽造 X-Forwarded-For；請只填前置代理那一台的 IP（/32）。"
fi

# 對外路徑前綴同時寫進前端靜態檔與登入 cookie 的 Path；格式不對時要到使用者登入後一換頁就被登出才會發現。
app_base_path="$(envv OUTER_BASE_PATH)"
if [[ -n "$app_base_path" && ! "$app_base_path" =~ ^(/[a-z0-9_-]+)+$ ]]; then
  fail "OUTER_BASE_PATH 必須留空，或是以 / 開頭、由小寫英數、連字號或底線組成、不含結尾斜線的路徑（例如 /${project}），目前是：${app_base_path}"
fi
[[ -n "$(envv WEB_PORT)" ]] || fail "deploy/.env.${environment} 缺少 WEB_PORT（這個專案對外的 port，同一台主機上每個專案要不同）。"

deploy_mode="${mode_override:-$(envv DEPLOY_MODE)}"; deploy_mode="${deploy_mode:-build}"
[[ "$deploy_mode" == build || "$deploy_mode" == offline ]] || fail "DEPLOY_MODE 只接受 build 或 offline，目前是：${deploy_mode}"
tag="$(image_tag)"
info "映像來源：${deploy_mode}；標籤：${tag}"

# ── 準備映像 ─────────────────────────────────────────────────
if [[ "$deploy_mode" == offline ]]; then
  if [[ "$skip_image_load" == false ]]; then
    if [[ -z "$image_tar" ]]; then
      image_tar="$(ls -t "${repo_root}/deploy/dist/${project}-images-"*.tar.gz 2>/dev/null | head -1 || true)"
      [[ -n "$image_tar" ]] || fail "deploy/dist/ 沒有 ${project}-images-*.tar.gz。請在開發機執行 ./deploy/export-images.sh --environment=${environment} 後把檔案放進來。"
    fi
    [[ -f "$image_tar" ]] || fail "找不到映像檔：${image_tar}"
    info "載入映像：${image_tar}（需要一點時間）…"
    docker load -i "$image_tar"
  fi
else
  build_images "$tag" "$app_base_path" "" "$(envv PUBLIC_SITE_URL)" || fail "映像建置失敗，請看上面的建置輸出。"
  for image in $(conf_list BASE_IMAGES); do
    docker image inspect "$image" >/dev/null 2>&1 || docker pull "$image"
  done
fi

# 名稱必須與 deploy/compose.yaml 的 image 一致，否則 compose 會判定映像不存在。
# 前端的對外路徑前綴在建置時寫進靜態檔，映像標籤記錄當時的值；與 .env 不同時整個網站的連結都會錯。
image_error=0
while IFS= read -r item; do
  [[ -z "$item" ]] && continue
  image="${item##*=}:${tag}"
  if ! docker image inspect "$image" >/dev/null 2>&1; then
    echo "  [X] 缺少映像：${image}" >&2; image_error=1; continue
  fi
  built_base="$(docker image inspect --format '{{ index .Config.Labels "app.base-path" }}' "$image" 2>/dev/null || true)"
  [[ "$built_base" == "<no value>" ]] && built_base=""
  if docker image inspect --format '{{ json .Config.Labels }}' "$image" | grep -q '"app.base-path"' && [[ "$built_base" != "$app_base_path" ]]; then
    echo "  [X] ${image} 以路徑前綴「${built_base:-（根目錄）}」建置，但 OUTER_BASE_PATH 是「${app_base_path:-（根目錄）}」" >&2; image_error=1; continue
  fi
  echo "  [OK] ${image}"
done < <(app_images)
for image in $(conf_list BASE_IMAGES); do
  docker image inspect "$image" >/dev/null 2>&1 || { echo "  [X] 缺少映像：${image}（備份與還原需要）" >&2; image_error=1; }
done
if [[ "$image_error" -ne 0 ]]; then
  if [[ "$deploy_mode" == offline ]]; then
    fail "映像不齊全或前綴不符。請在開發機以同一個環境重新執行 ./deploy/export-images.sh --environment=${environment}。"
  fi
  fail "映像不齊全。公開映像可用 docker pull 取得：$(conf_list BASE_IMAGES)"
fi

# ── 共用資料庫 ───────────────────────────────────────────────
db_is_new=false
if uses_db; then
  ensure_args=()
  [[ "$start_shared_db" == true ]] && ensure_args=(--start-server)
  bash "${script_dir}/ensure-shared-db.sh" ${ensure_args[@]+"${ensure_args[@]}"}

  # 還原必須在 API 啟動之前：API 一旦先啟動，可能已經對空資料庫寫入資料。
  if [[ "$restore_backup" == true ]]; then
    bash "${script_dir}/restore.sh" --yes --no-restart
  fi

  # 健康檢查只看得到資料庫連得上，schema 落後時 API 照樣「健康」，要等使用者操作才出錯，
  # 所以在啟動前比對資料庫與程式的最新 migration，不符就要求明確加旗標。
  db_name="$(conf DB_NAME)"
  migrations_dir="$(conf MIGRATIONS_DIR)"
  history_table="$(conf MIGRATIONS_TABLE)"; history_table="${history_table:-__EFMigrationsHistory}"
  has_history="$(db_table_exists "$db_name" "$history_table")"
  if [[ -n "$migrations_dir" && "$has_history" == "0" ]]; then
    db_is_new=true
    info "${db_name} 是全新資料庫。"
    if [[ "$bootstrap" != true && "$restore_backup" != true ]]; then
      fail "全新資料庫需要建立資料表與第一個管理員：請加 --bootstrap 重新執行（要沿用其他機器的資料則改用 --restore-backup）。"
    fi
  elif [[ -n "$migrations_dir" ]]; then
    latest_code="$(ls "${repo_root}/${migrations_dir}" 2>/dev/null | grep -E '^[0-9]{14}_.+\.cs$' | grep -v '\.Designer\.cs$' | sort | tail -1 | sed 's/\.cs$//' || true)"
    latest_db="$(db_latest_migration "$db_name" "$history_table")"
    info "資料庫 schema：${latest_db:-（無）}；程式：${latest_code:-（無）}"
    if [[ "$latest_db" < "$latest_code" && "$migrate" != true ]]; then
      fail "資料庫 schema 落後於這個版本的程式。請先 ./deploy/backup.sh，再加 --migrate 重新執行。"
    fi
    [[ "$latest_db" > "$latest_code" ]] && warn "資料庫 schema 比程式新（可能部署了舊版），舊版程式可能無法正常運作。"
  fi
fi

if [[ "$bootstrap" == true && -n "$(conf ADMIN_COMMAND)" ]]; then
  [[ -n "$(envv BOOTSTRAP_ADMIN_EMAIL)" && -n "$(envv BOOTSTRAP_ADMIN_PASSWORD)" ]] \
    || fail "--bootstrap 需要在 deploy/.env.${environment} 設定 BOOTSTRAP_ADMIN_EMAIL 與 BOOTSTRAP_ADMIN_PASSWORD，否則沒有帳號能登入。"
fi

# ── 一次性指令：migration 與第一個管理員 ──────────────────────
app_service="$(conf APP_SERVICE)"
if [[ "$migrate" == true ]]; then
  if [[ -z "$(conf MIGRATE_COMMAND)" ]]; then
    warn "這個專案沒有設定 MIGRATE_COMMAND，略過 --migrate。"
  else
    info "套用資料庫 migration…"
    dc run --rm --no-deps -T "$app_service" $(conf MIGRATE_COMMAND) || fail "migration 失敗，請看上面的輸出；資料庫維持原狀或停在失敗的那一步。"
  fi
fi
if [[ "$bootstrap" == true && -n "$(conf ADMIN_COMMAND)" ]]; then
  info "建立第一個管理員 $(envv BOOTSTRAP_ADMIN_EMAIL)…"
  if ! printf '%s\n' "$(envv BOOTSTRAP_ADMIN_PASSWORD)" | dc run --rm --no-deps -T "$app_service" $(conf ADMIN_COMMAND) "$(envv BOOTSTRAP_ADMIN_EMAIL)"; then
    warn "沒有建立管理員（帳號已存在或密碼不符規則），請看上面的訊息。"
  fi
fi

# ── 啟動 ─────────────────────────────────────────────────────
info "啟動服務…"
dc up -d --no-build --remove-orphans

info "等待服務就緒…"
wait_healthy 150 || fail "服務在預期時間內沒有就緒。請查看：./deploy/dc.sh ps 與 ./deploy/dc.sh logs --tail=100"

web_port="$(envv WEB_PORT)"
echo ""
echo "==== 部署完成（${environment:-既有 .env}／${deploy_mode}／${tag}）===="
if [[ -n "$app_base_path" ]]; then
  echo "對外網址：https://<前置代理的網域>${app_base_path}/（前置代理剝除前綴後轉到 ${web_bind}:${web_port}）"
  echo "  直接開 http://${web_bind}:${web_port}/ 會缺樣式，屬預期現象；本機驗證可啟動模擬的前置代理："
  echo "  ./deploy/dc.sh --profile dev-proxy up -d dev-proxy，再開 http://127.0.0.1:$(envv DEV_PROXY_PORT)${app_base_path}/"
else
  echo "網址：http://${web_bind}:${web_port}/"
fi
echo "維運指令：./deploy/dc.sh ps | logs -f ${app_service:-api} | restart"
if [[ "$bootstrap" == true && "$db_is_new" == true ]]; then
  echo "管理員已建立：登入後請立即修改密碼，並把 deploy/.env.${environment} 的 BOOTSTRAP_ADMIN_PASSWORD 清空。"
fi
if [[ "$restore_backup" == true ]]; then
  echo "已還原備份：簽章金鑰與來源環境不同時，所有人需要重新登入。"
fi
