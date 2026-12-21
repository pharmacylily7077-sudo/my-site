@echo off
if not exist "%~dp0nsips-server.ps1" (
  echo [エラー] ZIPファイルを展開せずに実行しています！
  echo フォルダ上部の「すべて展開」を押してから、展開後のフォルダ内で実行してください。
  pause
  exit /b 1
)
echo ====================================================
echo  Lily iPad コネクト (フォルダ選択起動 / 共有フォルダ対応)
echo ====================================================
echo.
if "%PORT%"=="" set "PORT=8787"
echo 次の画面で C:\SIPS1 または \\ファーミーPC名\SIPS1 を選択してください。
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0nsips-server.ps1" -PickFolder -Port %PORT%
pause
