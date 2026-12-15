# 前端映像：Node 階段建置靜態檔，執行階段以非 root 的 nginx 提供靜態檔並把 /api 轉給 API。建置內容根目錄為專案根目錄。
#
# 對外路徑前綴（OUTER_BASE_PATH）在建置時寫進靜態檔，並記在映像標籤 app.base-path；
# deploy.sh 部署前比對它與 deploy/.env 的 OUTER_BASE_PATH，不同就要求重新建置，避免整站連結錯誤。
FROM node:24-alpine AS build
WORKDIR /src
COPY package.json package-lock.json ./
COPY apps/web/package.json apps/web/
RUN npm ci --no-audit --no-fund
COPY apps/web/ apps/web/
ARG OUTER_BASE_PATH=
ENV OUTER_BASE_PATH=$OUTER_BASE_PATH
# 公開網站的對外網址（canonical、sitemap 使用）；沒有公開網站或尚未決定網域時留空
ARG PUBLIC_SITE_URL=
ENV PUBLIC_SITE_URL=$PUBLIC_SITE_URL
RUN npm run build --workspace apps/web

FROM nginxinc/nginx-unprivileged:1.27-alpine
ARG OUTER_BASE_PATH=
LABEL app.base-path=$OUTER_BASE_PATH
# 只代入這些變數，nginx 自己的 $uri 等變數維持原樣（API_UPSTREAM 只有純前端專案使用）
ENV NGINX_ENVSUBST_FILTER=^(TRUSTED_PROXY_CIDR|API_UPSTREAM)$
COPY deploy/nginx/default.conf.template /etc/nginx/templates/default.conf.template
# 勾選能力帶來的轉送規則（deploy/nginx/locations/*.conf.template）；沒有勾選時資料夾只有說明檔
COPY deploy/nginx/locations/ /etc/nginx/templates/locations/
COPY --from=build /src/apps/web/dist /usr/share/nginx/html
EXPOSE 8080
