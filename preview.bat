@echo off
setlocal EnableExtensions
chcp 65001 >nul
title workbench - local preview

REM pushd (not cd /d) so this also works from a UNC share like \\NAS\Files\...
pushd "%~dp0"
if errorlevel 1 (
  echo [ERROR] Cannot enter project folder.
  pause
  exit /b 1
)

echo ==========================================================
echo   workbench  :  Local Preview
echo ==========================================================
echo.

set "NODE_EXE=C:\Program Files\nodejs\node.exe"
if not exist "%NODE_EXE%" set "NODE_EXE=node"
"%NODE_EXE%" -v >nul 2>&1
if errorlevel 1 goto :no_node

set "PREVIEW_DATA=%LOCALAPPDATA%\workbench-preview\data"
if not exist "%PREVIEW_DATA%" mkdir "%PREVIEW_DATA%"
set "SEED=%~dp0tmp\preview-data"
if exist "%PREVIEW_DATA%\app.db" goto :seeded
if not exist "%SEED%\app.db" goto :seeded
echo Seeding preview data from project snapshot...
copy /Y "%SEED%\app.db" "%PREVIEW_DATA%\" >nul 2>&1
if exist "%SEED%\app.db-wal" copy /Y "%SEED%\app.db-wal" "%PREVIEW_DATA%\" >nul 2>&1
if exist "%SEED%\app.db-shm" copy /Y "%SEED%\app.db-shm" "%PREVIEW_DATA%\" >nul 2>&1
if exist "%SEED%\secret.key" copy /Y "%SEED%\secret.key" "%PREVIEW_DATA%\" >nul 2>&1
if exist "%SEED%\config.json" copy /Y "%SEED%\config.json" "%PREVIEW_DATA%\" >nul 2>&1
:seeded
set "ZJ_DATA_DIR=%PREVIEW_DATA%"
set "PORT=8765"

if exist "node_modules\fastify\package.json" goto :deps_ok
echo Installing dependencies for the first time, please wait...
echo.
call npm install --no-audit --no-fund
if errorlevel 1 goto :npm_fail
:deps_ok

if exist "node_modules\better-sqlite3\build\Release\better_sqlite3.node" goto :native_ok
echo Preparing native SQLite binding for better-sqlite3...
call npm rebuild better-sqlite3
if errorlevel 1 goto :rebuild_fail
if exist "node_modules\better-sqlite3\build\Release\better_sqlite3.node" goto :native_ok
call npm approve-scripts better-sqlite3
call npm rebuild better-sqlite3
if not exist "node_modules\better-sqlite3\build\Release\better_sqlite3.node" goto :rebuild_fail
:native_ok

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

powershell -NoProfile -Command "Get-NetTCPConnection -LocalPort %PORT% -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }" >nul 2>&1

start "" http://127.0.0.1:%PORT%
"%NODE_EXE%" server\index.js

echo.
echo Preview stopped.
popd
pause
exit /b 0

:no_node
echo [ERROR] Node.js not found. Install it from https://nodejs.org then run this again.
popd
pause
exit /b 1

:npm_fail
echo.
echo [ERROR] npm install failed. Check the network (npm registry) and try again.
popd
pause
exit /b 1

:rebuild_fail
echo.
echo [ERROR] better-sqlite3 native build failed.
echo         Try in the project folder: npm approve-scripts better-sqlite3 ^&^& npm rebuild better-sqlite3
popd
pause
exit /b 1
