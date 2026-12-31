@echo off
setlocal
cd /d "%~dp0"
set "ELECTRON_RUN_AS_NODE="
set "NODE_ENV=production"
if not exist "node_modules\electron\dist\electron.exe" goto missing
if not exist ".vite\build\main.cjs" goto missing
if not exist ".vite\build\preload.cjs" goto missing
if not exist ".vite\renderer\main_window\world.html" goto missing
if /i "%~1"=="--pinewater" (
  start "Zoo Design Studio" "node_modules\electron\dist\electron.exe" "scripts\open-zoo-play.cjs" --pinewater
) else (
  start "Zoo Design Studio" "node_modules\electron\dist\electron.exe" "scripts\open-zoo-play.cjs"
)
exit /b

:missing
echo Install the ZDS dependencies and build the desktop app with npm run tronb:vite:prod.
echo See ZOO-PLAY.md for the local setup.
pause
exit /b 1
