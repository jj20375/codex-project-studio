# 前端映像：Node 階段建置靜態檔，執行階段以非 root 的 nginx 提供靜態檔並把 /api 轉給 API。建置內容根目錄為專案根目錄。
FROM node:24-alpine AS build
WORKDIR /src
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --no-audit --no-fund --workspace @starter/web --include-workspace-root
COPY apps/web/ apps/web/
RUN npm run build --workspace @starter/web

FROM nginxinc/nginx-unprivileged:1.27-alpine
ENV NGINX_ENVSUBST_FILTER=^TRUSTED_PROXY_CIDR$
COPY deploy/nginx/default.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /src/apps/web/dist /usr/share/nginx/html
EXPOSE 8080
