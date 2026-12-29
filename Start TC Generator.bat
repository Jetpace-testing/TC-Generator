@echo off
rem Double-click to start the TC Generator; it opens in your browser.
rem Keep this window open while you use it. Close it to stop.
cd /d "%~dp0"
if not exist node_modules (
  echo Installing for the first time...
  call npm install || (pause & exit /b 1)
)
node server.js --open
pause
