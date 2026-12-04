@echo off
setlocal
cd /d "%~dp0.."
for /f "usebackq delims=" %%P in (`powershell.exe -NoProfile -Command "[Environment]::GetEnvironmentVariable('Path','User')"`) do set "PATH=%PATH%;%%P"
where node.exe >nul 2>&1
if errorlevel 1 (
  echo Node.js was not found in PATH. Install Node.js and restart Windows Explorer.
  exit /b 1
)
call node.exe scripts\windows-dev-supervisor.mjs
set "result=%errorlevel%"
if not "%result%"=="0" (
  echo.
  echo Dev exited with error %result%.
)
exit /b %result%
