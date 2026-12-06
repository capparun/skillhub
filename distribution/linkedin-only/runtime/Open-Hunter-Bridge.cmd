@echo off
setlocal
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js was not found. No changes were made. Contact support.
  pause
  exit /b 2
)
node "%~dp0foreground-bridge.mjs"
set "HUNTER_BRIDGE_EXIT=%ERRORLEVEL%"
echo.
echo Bridge window finished. Exit code: %HUNTER_BRIDGE_EXIT%
pause
exit /b %HUNTER_BRIDGE_EXIT%
