#!/usr/bin/env bash
# docker compose 的薄包裝：自動帶上 deploy/compose.yaml、deploy/deploy.conf 與 deploy/.env，其餘參數原樣往下傳。
# 日常維運一律用這支，不要直接下 docker compose。本檔為藍圖固定檔。
#
#   ./deploy/dc.sh ps
#   ./deploy/dc.sh logs -f api
#   ./deploy/dc.sh restart
#   ./deploy/dc.sh exec web nginx -t
set -euo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=deploy/compose-lib.sh
source "${script_dir}/compose-lib.sh"

dc "$@"
