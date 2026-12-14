@echo off
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Install Node.js 22 or newer, then launch this file again.
  pause
  exit /b 1
)
if not exist node_modules\ws\index.js goto install
if not exist node_modules\three\build\three.module.js goto install
goto start
:install
call npm install --omit=dev --ignore-scripts --no-audit --no-fund
if errorlevel 1 (
  pause
  exit /b 1
)
:start
node scripts\serve.cjs --lan
pause
