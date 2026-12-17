@echo off
rem Windows: double-click this file to start StudentFund.
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js was not found. Install Node.js 24 LTS from https://nodejs.org and run this file again.
  pause
  exit /b 1
)

node scripts\start.mjs
echo.
echo Stopped.
pause
