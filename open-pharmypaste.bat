@echo off
set "PORT=8787"
if exist "%~dp0.data\active-port.txt" (
  for /f "usebackq tokens=1" %%P in ("%~dp0.data\active-port.txt") do set "PORT=%%P"
)
set "URL=http://localhost:%PORT%/pc-paste.html"
echo ファーミー転記パレットを開きます: %URL%
if exist "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" (
  start "" "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" --app=%URL% --window-size=440,860
  exit /b 0
)
if exist "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe" (
  start "" "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe" --app=%URL% --window-size=440,860
  exit /b 0
)
start "" "%URL%"
