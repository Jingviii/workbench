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
$imageTag = "$imageName`:$version"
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

Write-Host "========================================" -ForegroundColor Cyan
Write-Host "  Build: $imageTag" -ForegroundColor Cyan
if ($Push) { Write-Host "  Push to: ghcr.io/$ghcrUser/$imageTag" -ForegroundColor Cyan }
Write-Host "========================================" -ForegroundColor Cyan

# 1. Build image
Write-Host "`n[1/3] Building image..." -ForegroundColor Yellow
docker build --platform linux/amd64 -t $imageTag .
if ($LASTEXITCODE -ne 0) { throw "Build failed" }

Write-Host "`nImage info:" -ForegroundColor Yellow
docker images $imageTag --format "  {{.Repository}}:{{.Tag}}  {{.Size}}"

# 2. Push to GHCR
if ($Push) {
    Write-Host "`n[2/3] Login and push to GHCR..." -ForegroundColor Yellow
    $ghcrImage = "ghcr.io/$ghcrUser/$imageTag"
    $ghcrLatest = "ghcr.io/$ghcrUser/$imageName`:latest"

    $ghcrToken | docker login ghcr.io -u $ghcrUser --password-stdin
    if ($LASTEXITCODE -ne 0) { throw "GHCR login failed" }

    docker tag $imageTag $ghcrImage
    docker tag $imageTag $ghcrLatest

    docker push $ghcrImage
    docker push $ghcrLatest

    Write-Host "  Pushed:" -ForegroundColor Green
    Write-Host "    $ghcrImage"
    Write-Host "    $ghcrLatest"
}

# 3. Export tar (optional)
if ($ExportTar) {
    Write-Host "`n[3/3] Exporting tar..." -ForegroundColor Yellow
    if (Test-Path $tarFile) { Remove-Item $tarFile -Force }
    docker save $imageTag -o $tarFile
    $sizeMB = [math]::Round((Get-Item $tarFile).Length / 1MB, 1)
    Write-Host "  Exported: $tarFile ($sizeMB MB)" -ForegroundColor Green
} else {
    Write-Host "`n[3/3] Skip tar export (add -ExportTar to export)" -ForegroundColor DarkGray
}

Write-Host "`n========================================" -ForegroundColor Green
Write-Host "  Done!" -ForegroundColor Green
Write-Host "========================================" -ForegroundColor Green
