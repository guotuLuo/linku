@echo off
setlocal
title BullBear
chcp 65001 >nul
set "ELECTRON_RUN_AS_NODE="
set "BB_NODE="
for %%I in (node.exe) do set "BB_NODE=%%~$PATH:I"
if defined BULLBEAR_NODE set "BB_NODE=%BULLBEAR_NODE%"
if not defined BB_NODE goto missing
if not exist "%BB_NODE%" goto missing
"%BB_NODE%" -e "process.exit(Number(process.versions.node.split('.')[0])>=22?0:1)"
if errorlevel 1 goto missing
if defined BULLBEAR_TEST_HIDDEN (
  "%BB_NODE%" "%~dp0runtime\windows.cjs" --desktop
) else (
  start "BullBear" /min "%BB_NODE%" "%~dp0runtime\windows.cjs" --desktop
)
exit /b %errorlevel%
:missing
echo 找不到 Node.js 22 或更高版本。请在本机安装 Node.js 24 或设置 BULLBEAR_NODE。
if not defined BULLBEAR_TEST_HIDDEN pause
exit /b 1
