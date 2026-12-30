@echo off
setlocal
title BullBear Web
chcp 65001 >nul
set "ELECTRON_RUN_AS_NODE=1"
if not defined BULLBEAR_DATA set "BULLBEAR_DATA=%~dp0..\BullBear-Web-Data"
"%~dp0runtime\BullBear.Host.exe" "%~dp0runtime\resources\app.asar\web.cjs" --open-browser
if errorlevel 1 (
  if not defined BULLBEAR_TEST_HIDDEN pause
  exit /b 1
)
endlocal
