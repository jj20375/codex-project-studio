#!/usr/bin/env bash
# 在開發機（Mac／Linux）建置 linux/amd64 映像並打包成單一 tar.gz，供無法連網或不想在目標機建置的環境離線部署。
# 目標機只需要這份專案（不含 .git、node_modules、backups）加上這個 tar，不用 .NET SDK、Node，也不必連 Docker Hub。
# 本檔為藍圖固定檔；Windows 開發機用同名的 export-images.ps1。
#
#   ./deploy/export-images.sh --environment=demo        讀 deploy/.env.demo 的 IMAGE_TAG 與 OUTER_BASE_PATH
#   ./deploy/export-images.sh --environment=demo --tag=20261214-1   指定這一版的標籤（回退時用得到）
#   ./deploy/export-images.sh --skip-build              只重新打包目前已存在的映像
#
# 產出 deploy/dist/<專案代號>-images-<時間>.tar.gz，放到目標機的 deploy/dist/ 後執行
#   ./deploy/deploy.sh --environment=demo --offline
set -euo pipefail

# Apple Silicon 預設會建出 arm64 映像，載到 amd64 的伺服器會以 exec format error 啟動失敗，
# 而且訊息看不出是架構問題，所以強制指定並在打包前逐一驗證。
readonly TARGET_PLATFORM="${TARGET_PLATFORM:-linux/amd64}"

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=deploy/compose-lib.sh
source "${script_dir}/compose-lib.sh"

environment=""
tag=""
skip_build=false
for arg in "$@"; do
  case "$arg" in
    --environment=*) environment="${arg#*=}" ;;
    --tag=*) tag="${arg#*=}" ;;
    --skip-build) skip_build=true ;;
    -h|--help) sed -n '2,13p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) fail "未知參數：$arg" ;;
  esac
done
require_docker
project="$(conf PROJECT)"

# 標籤與路徑前綴必須與目標機 deploy/.env.<環境> 一致，否則 deploy.sh 會找不到映像或判定前綴不符。
base_path=""
site_url=""
if [[ -n "$environment" ]]; then
  profile="${repo_root}/deploy/.env.${environment}"
  [[ -f "$profile" ]] || profile="${profile}.example"
  [[ -f "$profile" ]] || fail "找不到 deploy/.env.${environment}。"
  [[ -n "$tag" ]] || tag="$(env_value IMAGE_TAG "$profile")"
  base_path="$(env_value OUTER_BASE_PATH "$profile")"
  site_url="$(env_value PUBLIC_SITE_URL "$profile")"
fi
tag="${tag:-latest}"
[[ "$tag" =~ ^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$ ]] || fail "映像標籤只能包含英數、底線、點與連字號：${tag}"

built=()
while IFS= read -r item; do [[ -n "$item" ]] && built+=("${item##*=}:${tag}"); done < <(app_images)
read -r -a pulled <<< "$(conf_list BASE_IMAGES)"

if [[ "$skip_build" == false ]]; then
  info "建置應用程式映像（${TARGET_PLATFORM}，標籤 ${tag}，路徑前綴 ${base_path:-無}）…"
  build_images "$tag" "$base_path" "$TARGET_PLATFORM" "$site_url" || fail "映像建置失敗。"
  for image in ${pulled[@]+"${pulled[@]}"}; do
    # 本機已有目標平台內容就不再下載；docker save --platform 在該平台內容不在本機時一定會失敗，用它判斷最可靠。
    if docker save --platform "$TARGET_PLATFORM" "$image" >/dev/null 2>&1; then
      info "${image} 本機已有 ${TARGET_PLATFORM} 內容，略過下載。"
    else
      docker pull --platform "$TARGET_PLATFORM" "$image"
    fi
  done
fi

info "驗證映像架構…"
probe_error="$(mktemp)"
trap 'rm -f "$probe_error"' EXIT
arch_error=0
for image in "${built[@]}" ${pulled[@]+"${pulled[@]}"}; do
  if docker save --platform "$TARGET_PLATFORM" "$image" >/dev/null 2>"$probe_error"; then
    echo "  [OK] ${image}"
  else
    echo "  [X] ${image} — $(head -1 "$probe_error")" >&2
    arch_error=1
  fi
done
[[ "$arch_error" -eq 0 ]] || fail "有映像沒有 ${TARGET_PLATFORM} 內容，載到目標機會啟動失敗。請不帶 --skip-build 重新執行。"

dist_dir="${repo_root}/deploy/dist"
mkdir -p "$dist_dir"
out="${dist_dir}/${project}-images-$(date +%Y%m%d-%H%M).tar.gz"
info "打包成 ${out} …"
# --platform 不能省：公開映像在本機是多平台 index，不指定時會嘗試匯出所有平台而失敗。
docker save --platform "$TARGET_PLATFORM" "${built[@]}" ${pulled[@]+"${pulled[@]}"} | gzip -c > "${out}.partial"
mv "${out}.partial" "$out"

echo ""
echo "==== 匯出完成 ===="
echo "映像檔：${out}（$(du -h "$out" | cut -f1)，標籤 ${tag}）"
echo "交給目標機：這份專案（不含 .git、node_modules、backups）＋這個檔案（放進 deploy/dist/）"
echo "目標機執行：./deploy/deploy.sh --environment=${environment:-<環境>} --offline"
echo "回退：目標機保留上一版映像時，./deploy/deploy.sh --environment=${environment:-<環境>} --offline --skip-image-load --image-tag=<上一版標籤>"
