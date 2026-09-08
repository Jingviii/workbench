@echo off
REM ==========================================================
REM  zaojia-workbench : local preview launcher
REM  Double-click to start. Close this window to stop.
REM
REM  Uses a separate data folder (tmp\preview-data) so it never
REM  touches your real data. Code changes show up on browser
REM  refresh - no rebuild needed.
REM ==========================================================
chcp 65001 >nul
cd /d "%~dp0"
title zaojia-workbench - local preview

echo ==========================================================
echo   zaojia-workbench  :  Local Preview
echo ==========================================================
echo.

REM --- locate node ---
set "NODE_EXE=C:\Program Files\nodejs\node.exe"
if not exist "%NODE_EXE%" set "NODE_EXE=node"
"%NODE_EXE%" -v >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Node.js not found.
  echo         Install it from https://nodejs.org  then run this again.
  echo.
  pause
  exit /b 1
)

REM --- preview settings (isolated data, own port) ---
set "ZJ_DATA_DIR=%~dp0tmp\preview-data"
set "PORT=8765"
if not exist "%ZJ_DATA_DIR%" mkdir "%ZJ_DATA_DIR%"

REM --- make sure dependencies are installed ---
if not exist "%~dp0node_modules" (
  echo Installing dependencies for the first time, please wait...
  echo.
  call npm install
  if errorlevel 1 (
    echo.
    echo [ERROR] npm install failed.
    pause
    exit /b 1
  )
)

echo   Data folder : %ZJ_DATA_DIR%
echo   URL         : http://127.0.0.1:%PORT%
echo.
echo   * First visit: set a password, then start using it.
echo   * After editing code: just refresh the browser. No rebuild.
echo   * Building a Docker image is only needed for NAS deployment.
echo.
echo   Close this window to stop the preview.
echo ==========================================================
echo.

REM --- kill old listener on preview port to avoid port conflict ---
powershell -NoProfile -Command "Get-NetTCPConnection -LocalPort %PORT% -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }" >nul 2>&1

start "" http://127.0.0.1:%PORT%
"%NODE_EXE%" server\index.js

echo.
echo Preview stopped.
pause
