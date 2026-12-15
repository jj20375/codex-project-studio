# API 映像：建置階段編譯 TypeScript，執行階段只裝正式相依套件，以非 root 執行。建置內容根目錄為專案根目錄。
FROM node:24-alpine AS build
WORKDIR /src
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --no-audit --no-fund --workspace @starter/api --include-workspace-root
COPY apps/api/ apps/api/
RUN npm run build --workspace @starter/api

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3001
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --omit=dev --no-audit --no-fund --workspace @starter/api && npm cache clean --force
COPY --from=build /src/apps/api/dist apps/api/dist
USER node
EXPOSE 3001
CMD ["node", "apps/api/dist/main.js"]
