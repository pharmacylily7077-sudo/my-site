@echo off
chcp 65001 > nul
echo ====================================================
echo  Lily iPad コネクト - NSIPS リアルタイム監視サーバー
echo ====================================================
echo.
if "%NSIPS_DIR%"=="" (
  set "NSIPS_DIR=%~dp0nsips-sample"
)
echo 監視フォルダ: %NSIPS_DIR%
echo.
echo ※ 薬局レセコンの NSIPS フォルダを監視する場合は、
echo   例: set NSIPS_DIR=C:\NSIPS
echo   と設定してから起動してください。
echo.
node "%~dp0server.js" --nsips-dir "%NSIPS_DIR%" --port 3000
pause
