@echo off
chcp 65001 > nul
echo ====================================================
echo  Lily iPad コネクト (Node.js不要 / Windows標準版)
echo ====================================================
echo.
if "%NSIPS_DIR%"=="" (
  if exist "C:\NSIPS" (
    set "NSIPS_DIR=C:\NSIPS"
  ) else (
    set "NSIPS_DIR=%~dp0nsips-sample"
  )
)
echo 監視フォルダ: %NSIPS_DIR%
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0nsips-server.ps1" -NsipsDir "%NSIPS_DIR%" -Port 3000
pause
