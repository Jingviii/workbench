# 造价个人工作台 —— 单容器镜像（linux/amd64）
# 多阶段构建：第一阶段混淆代码，第二阶段只打包生产依赖

# ===== 阶段1：构建（安装全部依赖 + 混淆）=====
FROM node:22-slim AS builder

WORKDIR /app

# 编译工具（better-sqlite3 + 混淆需要）；apt 换国内源加速构建
RUN sed -i 's|deb.debian.org/debian|mirrors.aliyun.com/debian|g' /etc/apt/sources.list.d/debian.sources \
    && apt-get update && apt-get install -y --no-install-recommends \
    python3 make g++ \
    && rm -rf /var/lib/apt/lists/*

# 依赖层只认 package-lock.json：安装前用 lock 根生成临时 package.json，
# 这样发版只改 package.json 的 version 不会让 npm ci 层缓存失效（真实 package.json 最后再 COPY）
COPY package-lock.json ./
RUN node -e "const fs=require('fs'),l=require('./package-lock.json'),r=l.packages[''];fs.writeFileSync('package.json',JSON.stringify({name:r.name||l.name||'app',version:r.version||l.version||'0.0.0',private:true,engines:r.engines||{},dependencies:r.dependencies||{},devDependencies:r.devDependencies||{}},null,2)+'\n')"
RUN npm ci --include=dev && npm cache clean --force

COPY server/ ./server/
COPY scripts/ ./scripts/

# 混淆 server/ 目录
RUN node scripts/obfuscate.js

# ===== 阶段2：生产镜像（只保留运行所需）=====
FROM node:22-slim

ENV TZ=Asia/Shanghai \
    NODE_ENV=production

WORKDIR /app

# 编译工具仅临时使用（better-sqlite3 编译），装完依赖后立即卸载，减小镜像体积；apt 换国内源加速构建
# 同上：安装依赖阶段不读真实 package.json，避免版本号变化触发 npm ci 重装
COPY package-lock.json ./
RUN node -e "const fs=require('fs'),l=require('./package-lock.json'),r=l.packages[''];fs.writeFileSync('package.json',JSON.stringify({name:r.name||l.name||'app',version:r.version||l.version||'0.0.0',private:true,engines:r.engines||{},dependencies:r.dependencies||{},devDependencies:r.devDependencies||{}},null,2)+'\n')"
RUN sed -i 's|deb.debian.org/debian|mirrors.aliyun.com/debian|g' /etc/apt/sources.list.d/debian.sources \
    && apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
    && npm ci --omit=dev \
    && npm cache clean --force \
    && apt-get purge -y --auto-remove python3 make g++ \
    && rm -rf /var/lib/apt/lists/*

# 从 builder 复制混淆后的代码
# 前端按目录分层：字体（48MB，几乎不动）放最前，js / css / html 各自独立成层。
# Docker 层是内容寻址：同一层任一字节变化整层重传，拆开后改 JS 只需重传约 0.8MB，不再拖着字体走。
COPY public/fonts ./public/fonts
COPY --from=builder /app/server ./server/
COPY public/css ./public/css
COPY public/js ./public/js
COPY public/index.html ./public/index.html
COPY public/package.json ./public/package.json
# 真实 package.json 最后再 COPY，保证 /api/health 的版本号是真实版本，也不影响依赖缓存
COPY package.json ./package.json

RUN mkdir -p /data /files
VOLUME ["/data", "/files"]
EXPOSE 8765

CMD ["node", "server/index.js"]
