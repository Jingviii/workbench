@echo off
rem Build & export image for UGREEN NAS (linux/amd64)
rem Usage: build-image.bat [version]  (default 1.0.0)
setlocal
set "VERSION=1.0.0"
if not "%~1"=="" set "VERSION=%~1"
set "IMAGE=zaojia-workbench:%VERSION%"
set "TAR=zaojia-workbench-%VERSION%.tar"

cd /d "%~dp0.."

where docker >nul 2>nul
if errorlevel 1 (
  echo [ERROR] docker not found. Please install and start Docker Desktop first.
  exit /b 1
)

echo Building image %IMAGE% (linux/amd64) ...
docker build --platform linux/amd64 -t %IMAGE% .
if errorlevel 1 (
  echo [ERROR] docker build failed. See messages above.
  exit /b 1
)

echo Exporting image to %TAR% ...
docker save %IMAGE% -o %TAR%
if errorlevel 1 (
  echo [ERROR] docker save failed.
  exit /b 1
)

echo.
echo Done: %TAR%
echo Next: UGOS -^> Container Manager -^> Images -^> Import, choose this tar file.
echo.
endlocal
