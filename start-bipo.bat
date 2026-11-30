@echo off
chcp 936 >nul
title Trajectory Viewer (BiPo212 folder) - close this window to stop
cd /d "C:\Users\Kaiwe\Desktop\harbor-trajectory-viewer"

if not exist "dist\index.html" (
  echo   [!] dist\index.html missing. Run: bun run build
  pause
  exit /b 1
)
where node >nul 2>nul
if errorlevel 1 (
  echo   [!] Node.js not found. Install from https://nodejs.org
  pause
  exit /b 1
)

set ROOT=C:\Users\Kaiwe\Desktop\BiPo212-v1.3\trajectories
if not exist "%ROOT%" (
  echo   [!] Not found: %ROOT%
  pause
  exit /b 1
)

echo.
echo   Scanning: %ROOT%
echo   The browser opens automatically; pick a run on the left.
echo   Close this window to stop the server.
echo.

node bin\cli.js "%ROOT%" -p 4180
echo.
echo   Server stopped.
pause
