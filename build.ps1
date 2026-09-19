# 一键构建 Docker 镜像 → 推送到 GHCR → 导出 tar（可选）
# 用法：
#   仅构建+推送: .\build.ps1 -Push
#   构建+推送+导出tar: .\build.ps1 -Push -ExportTar
#
# 首次使用需设置环境变量（Windows PowerShell）：
#   $env:GHCR_USER = "你的GitHub用户名"
#   $env:GHCR_TOKEN = "你的GitHub Token"
#   或写入系统环境变量永久保存

param(
    [switch]$Push,        # 推送到 GHCR
    [switch]$ExportTar    # 同时导出 tar 文件
)

$ErrorActionPreference = "Stop"

# 从 package.json 读取版本号
node -e "require('fs').writeFileSync('.version', require('./package.json').version)"
$version = Get-Content .version
Remove-Item .version

$imageName = "workbench"
$imageTag = "$imageName`:$version"
$tarFile = "$imageName-$version.tar"

# GHCR 配置
$ghcrUser = $env:GHCR_USER
$ghcrToken = $env:GHCR_TOKEN

if ($Push -and (-not $ghcrUser -or -not $ghcrToken)) {
    Write-Host "错误：未设置 GHCR_USER / GHCR_TOKEN 环境变量" -ForegroundColor Red
    Write-Host "请先执行：" -ForegroundColor Yellow
    Write-Host '  $env:GHCR_USER = "你的GitHub用户名"'
    Write-Host '  $env:GHCR_TOKEN = "你的GitHub Token"'
    exit 1
}

Write-Host "========================================" -ForegroundColor Cyan
Write-Host "  构建镜像: $imageTag" -ForegroundColor Cyan
if ($Push) { Write-Host "  推送到: ghcr.io/$ghcrUser/$imageTag" -ForegroundColor Cyan }
Write-Host "========================================" -ForegroundColor Cyan

# 1. 构建镜像
Write-Host "`n[1/3] 构建镜像中..." -ForegroundColor Yellow
docker build --platform linux/amd64 -t $imageTag .
if ($LASTEXITCODE -ne 0) { throw "构建失败" }

# 显示镜像信息
Write-Host "`n镜像信息:" -ForegroundColor Yellow
docker images $imageTag --format "  镜像: {{.Repository}}:{{.Tag}}  大小: {{.Size}}"

# 2. 推送到 GHCR
if ($Push) {
    Write-Host "`n[2/3] 登录 GHCR 并推送..." -ForegroundColor Yellow
    $ghcrImage = "ghcr.io/$ghcrUser/$imageTag"

    # 登录 GHCR
    $ghcrToken | docker login ghcr.io -u $ghcrUser --password-stdin
    if ($LASTEXITCODE -ne 0) { throw "GHCR 登录失败" }

    # 打标签（版本号 + latest）
    $ghcrImage = "ghcr.io/$ghcrUser/$imageTag"
    $ghcrLatest = "ghcr.io/$ghcrUser/$imageName`:latest"
    docker tag $imageTag $ghcrImage
    docker tag $imageTag $ghcrLatest

    # 推送（版本号 + latest）
    docker push $ghcrImage
    docker push $ghcrLatest

    Write-Host "  推送成功:" -ForegroundColor Green
    Write-Host "    $ghcrImage"
    Write-Host "    $ghcrLatest"
}

# 3. 导出 tar（可选）
if ($ExportTar) {
    Write-Host "`n[3/3] 导出 tar 文件..." -ForegroundColor Yellow
    if (Test-Path $tarFile) { Remove-Item $tarFile -Force }
    docker save $imageTag -o $tarFile
    $sizeMB = [math]::Round((Get-Item $tarFile).Length / 1MB, 1)
    Write-Host "  导出: $tarFile ($sizeMB MB)" -ForegroundColor Green
} else {
    Write-Host "`n[3/3] 跳过 tar 导出（如需导出加 -ExportTar）" -ForegroundColor DarkGray
}

Write-Host "`n========================================" -ForegroundColor Green
Write-Host "  完成!" -ForegroundColor Green
Write-Host "========================================" -ForegroundColor Green
