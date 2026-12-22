@echo off
REM ==========================================================
REM  workbench : local preview launcher
REM  Double-click to start. Close this window to stop.
REM
REM  Uses a separate data folder (%LOCALAPPDATA%\workbench-preview\data) so it
REM  never touches your real data, and never keeps SQLite on the NAS share.
REM  First run seeds it from tmp\preview-data if that snapshot exists.
REM  Code changes show up on browser refresh - no rebuild needed.
REM ==========================================================
chcp 65001 >nul
REM pushd (not cd /d) so the bat also works when double-clicked from a UNC share
REM such as \\NAS\Files\... — pushd maps it to a temporary drive letter.
pushd "%~dp0"
title workbench - local preview

echo ==========================================================
echo   workbench  :  Local Preview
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

REM --- preview settings (isolated local data, own port) ---
REM SQLite/WAL does not like SMB shares, so keep the preview DB on this PC.
set "PREVIEW_DATA=%LOCALAPPDATA%\workbench-preview\data"
if not exist "%PREVIEW_DATA%" mkdir "%PREVIEW_DATA%"
set "SEED=%~dp0tmp\preview-data"
if not exist "%PREVIEW_DATA%\app.db" if exist "%SEED%\app.db" (
  echo Seeding preview data from project snapshot...
  copy /Y "%SEED%\app.db" "%PREVIEW_DATA%\" >nul 2>&1
  if exist "%SEED%\app.db-wal" copy /Y "%SEED%\app.db-wal" "%PREVIEW_DATA%\" >nul 2>&1
  if exist "%SEED%\app.db-shm" copy /Y "%SEED%\app.db-shm" "%PREVIEW_DATA%\" >nul 2>&1
  if exist "%SEED%\secret.key" copy /Y "%SEED%\secret.key" "%PREVIEW_DATA%\" >nul 2>&1
  if exist "%SEED%\config.json" copy /Y "%SEED%\config.json" "%PREVIEW_DATA%\" >nul 2>&1
)
set "ZJ_DATA_DIR=%PREVIEW_DATA%"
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

REM --- npm 11+ may ignore the better-sqlite3 build script until approved ---
if not exist "%~dp0node_modules\better-sqlite3\build\Release\better_sqlite3.node" (
  echo Preparing native SQLite binding for better-sqlite3...
  call npm approve-scripts better-sqlite3 >nul 2>&1
  call npm rebuild better-sqlite3
  if errorlevel 1 (
    echo.
    echo [WARN] better-sqlite3 rebuild failed. Try: npm approve-scripts better-sqlite3 ^&^& npm rebuild better-sqlite3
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
popd
pause
