@echo off
title Synkro
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Synkro needs Node.js 20 or newer. Get it from https://nodejs.org and run this again.
  pause
  exit /b 1
)
if not exist "node_modules\ws\" (
  echo Installing Synkro ^(first run only^)...
  call npm install --no-fund --no-audit
  if errorlevel 1 (
    pause
    exit /b 1
  )
)
node bin\synkro.js %*
if errorlevel 1 pause
