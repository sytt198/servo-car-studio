@echo off
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 22 is required for the local preview.
  pause
  exit /b 1
)
if not exist "dist\index.html" (
  echo Run npm ci and npm run build before opening the preview.
  pause
  exit /b 1
)
start "" "http://127.0.0.1:5186/"
node --no-maglev --no-turbofan --no-liftoff --no-wasm-tier-up scripts\serve.mjs
pause
