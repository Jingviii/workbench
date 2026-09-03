#!/usr/bin/env bash
# 打包镜像脚本：构建 linux/amd64 镜像并导出 tar，供绿联 NAS 导入
# 用法：bash scripts/build-image.sh [版本号，默认 1.0.0]
set -euo pipefail

VERSION="${1:-1.0.0}"
IMAGE="zaojia-workbench:${VERSION}"
TAR="zaojia-workbench-${VERSION}.tar"

cd "$(dirname "$0")/.."

if ! command -v docker >/dev/null 2>&1; then
  echo "错误：未检测到 docker 命令。请先安装并启动 Docker Desktop。" >&2
  exit 1
fi

echo "==> 构建镜像 ${IMAGE}（linux/amd64，绿联是 x86 架构）…"
docker build --platform linux/amd64 -t "${IMAGE}" .

echo "==> 导出镜像为 ${TAR} …"
docker save "${IMAGE}" -o "${TAR}"

SIZE=$(du -h "${TAR}" | cut -f1)
echo "==> 完成：${TAR}（${SIZE}）"
echo "    下一步：绿联 UGOS → 容器管理 → 镜像 → 导入，选择这个 tar 即可。"
