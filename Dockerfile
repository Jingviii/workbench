# 造价个人工作台 —— 单容器镜像（linux/amd64）
# FR-BASE-01 / FR-BASE-11：/data 放 SSD，/files 放 HDD
FROM node:22-slim

ENV TZ=Asia/Shanghai \
    NODE_ENV=production

WORKDIR /app

# 依赖层（独立 COPY 以利用缓存）
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY server/ ./server/
COPY public/ ./public/

RUN mkdir -p /data /files
VOLUME ["/data", "/files"]
EXPOSE 8765

CMD ["node", "server/index.js"]
