# Build Docker image -> push to GHCR -> export tar (optional)
# Usage:
#   Build + push:        .\build.ps1 -Push
#   Build + push + tar:  .\build.ps1 -Push -ExportTar
#   Build only:          .\build.ps1
#
# First time setup (permanent env vars):
#   [System.Environment]::SetEnvironmentVariable("GHCR_USER", "your_github_username", "User")
#   [System.Environment]::SetEnvironmentVariable("GHCR_TOKEN", "your_github_token", "User")

param(
    [switch]$Push,
    [switch]$ExportTar
)

# 注意：不要设 Stop —— docker 会把构建进度写到 stderr，Stop 会把它当成致命错误中断
$ErrorActionPreference = 'Continue'

# ---- 版本号：以 package.json 为唯一来源 ----
$version = (node -p "require('./package.json').version").Trim()
$imageName = 'workbench'

# ---- GHCR 凭据：优先当前会话，其次用户级环境变量 ----
$ghcrUser = [string]$env:GHCR_USER
if (-not $ghcrUser) { $ghcrUser = [string][Environment]::GetEnvironmentVariable('GHCR_USER', 'User') }
$ghcrToken = [string]$env:GHCR_TOKEN
if (-not $ghcrToken) { $ghcrToken = [string][Environment]::GetEnvironmentVariable('GHCR_TOKEN', 'User') }
$ghcrUser = $ghcrUser.Trim().ToLower()
$ghcrToken = $ghcrToken.Trim()

if ($Push -and (-not $ghcrUser -or -not $ghcrToken)) {
    Write-Host 'ERROR: GHCR_USER / GHCR_TOKEN not set' -ForegroundColor Red
    Write-Host '  $env:GHCR_USER = "your_github_username"' -ForegroundColor Yellow
    Write-Host '  $env:GHCR_TOKEN = "your_github_token"' -ForegroundColor Yellow
    exit 1
}

# 一次构建，直接打两个最终标签；不再额外生成本地 workbench:版本
$repoBase = 'ghcr.io/' + $ghcrUser + '/' + $imageName
$versionTag = $repoBase + ':' + $version
$latestTag = $repoBase + ':latest'
if (-not $Push) {
    $versionTag = $imageName + ':' + $version
    $latestTag = $versionTag
}

Write-Host '========================================' -ForegroundColor Cyan
Write-Host ('  Version : ' + $version)
Write-Host ('  Build   : ' + $versionTag)
Write-Host ('  Also tag: ' + $latestTag)
Write-Host '========================================' -ForegroundColor Cyan

if ($versionTag -notmatch '\S:\S') { throw "标签异常：$versionTag" }

# 1. Build（linux/amd64，走本机代理）
Write-Host "`n[1/2] Building image..." -ForegroundColor Yellow
docker build --platform linux/amd64 `
    --build-arg HTTP_PROXY=http://host.docker.internal:7897 `
    --build-arg HTTPS_PROXY=http://host.docker.internal:7897 `
    -t $versionTag -t $latestTag .
if ($LASTEXITCODE -ne 0) { throw 'Build failed' }

Write-Host "`nImage info:" -ForegroundColor Yellow
docker images $versionTag --format '  {{.Repository}}:{{.Tag}}  {{.Size}}'

# 2. Push（版本号 + latest 指向同一个镜像）
if ($Push) {
    Write-Host "`n[2/2] Login and push to GHCR..." -ForegroundColor Yellow
    $ghcrToken | docker login ghcr.io -u $ghcrUser --password-stdin
    if ($LASTEXITCODE -ne 0) { throw 'GHCR login failed' }

    docker push $versionTag
    if ($LASTEXITCODE -ne 0) { throw 'Push failed' }
    docker push $latestTag
    if ($LASTEXITCODE -ne 0) { throw 'Push failed' }

    Write-Host '  Pushed:' -ForegroundColor Green
    Write-Host ('    ' + $versionTag)
    Write-Host ('    ' + $latestTag)
} else {
    Write-Host "`n[2/2] Skip push (add -Push to push to GHCR)" -ForegroundColor DarkGray
}

# 3. Export tar (optional)
if ($ExportTar) {
    $tarFile = $imageName + '-' + $version + '.tar'
    Write-Host "`nExporting tar..." -ForegroundColor Yellow
    if (Test-Path $tarFile) { Remove-Item $tarFile -Force }
    docker save $versionTag -o $tarFile
    $sizeMB = [math]::Round((Get-Item $tarFile).Length / 1MB, 1)
    Write-Host ('  Exported: ' + $tarFile + ' (' + $sizeMB + ' MB)') -ForegroundColor Green
}

Write-Host "`n========================================" -ForegroundColor Green
Write-Host '  Done!' -ForegroundColor Green
Write-Host '========================================' -ForegroundColor Green
