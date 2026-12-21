@echo off
if not exist "%~dp0nsips-server.ps1" (
  echo [エラー] ZIPファイルを展開せずに実行しています！
  echo フォルダ上部の「すべて展開」を押してから、展開後のフォルダ内で実行してください。
  pause
  exit /b 1
)
echo ====================================================
echo  Lily iPad コネクト (Node.js不要 / Windows標準版)
echo ====================================================
echo.
if "%PORT%"=="" set "PORT=8787"
if "%NSIPS_DIR%"=="" (
  if exist "C:\SIPS1" (
    set "NSIPS_DIR=C:\SIPS1"
  ) else if exist "C:\NSIPS" (
    set "NSIPS_DIR=C:\NSIPS"
  ) else (
    set "NSIPS_DIR=%~dp0nsips-sample"
  )
)
echo 監視フォルダ: %NSIPS_DIR%
echo 使用ポート  : %PORT% (使用中の場合は自動で空きポートへ切替)
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0nsips-server.ps1" -NsipsDir "%NSIPS_DIR%" -Port %PORT%
pause
