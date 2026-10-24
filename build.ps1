# Build Docker image -> push to GHCR -> export tar (optional)
# Usage:
#   Build + push:        .\build.ps1 -Push
#   Build + push + tar:  .\build.ps1 -Push -ExportTar
#
# First time setup (permanent env vars):
#   [System.Environment]::SetEnvironmentVariable("GHCR_USER", "your_github_username", "User")
#   [System.Environment]::SetEnvironmentVariable("GHCR_TOKEN", "your_github_token", "User")

param(
    [switch]$Push,
    [switch]$ExportTar
)

$ErrorActionPreference = "Stop"

# Read version from package.json
node -e "require('fs').writeFileSync('.version', require('./package.json').version)"
$version = Get-Content .version
Remove-Item .version

$imageName = "workbench"
$version = $version.Trim()
$tarFile = "$imageName-$version.tar"

$ghcrUser = $env:GHCR_USER.ToLower()
$ghcrToken = $env:GHCR_TOKEN

if ($Push -and (-not $ghcrUser -or -not $ghcrToken)) {
    Write-Host "ERROR: GHCR_USER / GHCR_TOKEN not set" -ForegroundColor Red
    Write-Host "Run first:" -ForegroundColor Yellow
    Write-Host '  $env:GHCR_USER = "your_github_username"'
    Write-Host '  $env:GHCR_TOKEN = "your_github_token"'
    exit 1
}

# 构建时直接打上最终要用的标签：ghcr 版本号 + latest（不再额外生成本地 workbench:版本）
# 说明：多个标签共用同一份镜像层，不会重复占用磁盘，也不是重复打包
$ghcrRepo = "ghcr.io/$ghcrUser/$imageName"
$imageTag = if ($Push) { "$ghcrRepo`:$version" } else { "$imageName`:$version" }

Write-Host "========================================" -ForegroundColor Cyan
Write-Host "  Build: $imageTag" -ForegroundColor Cyan
if ($Push) { Write-Host "  Tag also: $ghcrRepo`:latest" -ForegroundColor Cyan }
Write-Host "========================================" -ForegroundColor Cyan

# 1. Build image（一次构建，两个标签）
Write-Host "`n[1/2] Building image..." -ForegroundColor Yellow
$buildArgs = @('build', '--platform', 'linux/amd64', '-t', $imageTag)
if ($Push) { $buildArgs += @('-t', "$ghcrRepo`:latest") }
$buildArgs += '.'
docker @buildArgs
if ($LASTEXITCODE -ne 0) { throw "Build failed" }

Write-Host "`nImage info:" -ForegroundColor Yellow
docker images $imageTag --format "  {{.Repository}}:{{.Tag}}  {{.Size}}"

# 2. Push to GHCR（版本号 + latest，推的是同一个镜像）
if ($Push) {
    Write-Host "`n[2/2] Login and push to GHCR..." -ForegroundColor Yellow
    $ghcrToken | docker login ghcr.io -u $ghcrUser --password-stdin
    if ($LASTEXITCODE -ne 0) { throw "GHCR login failed" }

    docker push "$ghcrRepo`:$version"
    docker push "$ghcrRepo`:latest"

    Write-Host "  Pushed:" -ForegroundColor Green
    Write-Host "    $ghcrRepo`:$version"
    Write-Host "    $ghcrRepo`:latest"
} else {
    Write-Host "`n[2/2] Skip push (add -Push to push to GHCR)" -ForegroundColor DarkGray
}

# 3. Export tar (optional)
if ($ExportTar) {
    Write-Host "`nExporting tar..." -ForegroundColor Yellow
    if (Test-Path $tarFile) { Remove-Item $tarFile -Force }
    docker save $imageTag -o $tarFile
    $sizeMB = [math]::Round((Get-Item $tarFile).Length / 1MB, 1)
    Write-Host "  Exported: $tarFile ($sizeMB MB)" -ForegroundColor Green
}

Write-Host "`n========================================" -ForegroundColor Green
Write-Host "  Done!" -ForegroundColor Green
Write-Host "========================================" -ForegroundColor Green
