@echo off
chcp 936 >nul
title Trajectory Viewer - close this window to stop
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

REM Drop a folder of runs here to have them listed on the left; leave it empty
REM to get the blank viewer and drag files in instead.
REM   default: BiPo212 runs (16 trials, no duplicates)
set ROOT=C:\Users\Kaiwe\Desktop\BiPo212-v1.3\trajectories
if not exist "%ROOT%" set ROOT=

echo.
if defined ROOT (
  echo   Scanning: %ROOT%
  echo   Pick a run on the left; close this window to stop the server.
) else (
  echo   Trajectory viewer is starting.
  echo   Drag a trajectory.json into the page; close this window to stop.
)
echo   Buttons in the top bar: Translate (Chinese) / Summarise (phase map).
echo.

if defined ROOT (
  node bin\cli.js "%ROOT%" -p 4180
) else (
  node bin\cli.js -p 4180
)
echo.
echo   Server stopped.
pause
