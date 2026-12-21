@echo off
chcp 65001 > nul
echo ====================================================
echo  iPad LAN接続 初回セットアップ (ポート3000許可)
echo ====================================================
net session > nul 2>&1
if %errorlevel% neq 0 (
  echo 管理者権限へ昇格してポート3000の許可を設定します...
  powershell -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)
netsh http add urlacl url=http://+:3000/ user=Everyone
netsh advfirewall firewall delete rule name="Lily iPad Connect 3000" > nul 2>&1
netsh advfirewall firewall add rule name="Lily iPad Connect 3000" dir=in action=allow protocol=TCP localport=3000
echo.
echo 設定が完了しました！
echo 今後は start-windows-no-node.bat をダブルクリックして起動できます。
pause
