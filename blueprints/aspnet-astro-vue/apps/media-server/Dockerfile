# 檔案服務映像：Node 直接執行 TypeScript（型別剝除），只安裝正式相依套件，以非 root 執行。建置內容根目錄為專案根目錄。
FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY apps/media-server/package.json apps/media-server/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY apps/media-server/src/ ./src/
# 上傳暫存與本機儲存模式的資料夾；compose 以 volume 掛在這裡
RUN mkdir -p /data && chown node:node /data
USER node
ENV MEDIA_HOST=0.0.0.0 MEDIA_PORT=5100 MEDIA_DATA_DIR=/data
EXPOSE 5100
HEALTHCHECK --interval=15s --timeout=5s --retries=5 CMD ["node", "-e", "fetch('http://127.0.0.1:5100/media/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "src/main.ts"]
