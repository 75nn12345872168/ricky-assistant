@echo off
setlocal
cd /d "%~dp0"
set "ELECTRON_RUN_AS_NODE="

if not exist "dist-electron\main.mjs" (
  echo Building Ricky Electron main process...
  call npm run build:electron
)

if not exist "dist\index.html" (
  echo Building Ricky renderer bundle...
  call npm run build:renderer
)

if exist "node_modules\electron\dist\electron.exe" (
  start "" "%~dp0node_modules\electron\dist\electron.exe" "%~dp0."
) else (
  start "" /B cmd /c "npm run start"
)

endlocal
exit /b 0
