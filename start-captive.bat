@echo off
setlocal
rem ============================================================
rem  Captive one-click start (no admin required)
rem  Order matters: node MUST bind UDP 53 BEFORE the hotspot
rem  starts, otherwise Windows ICS DNS proxy grabs port 53.
rem  Steps: stop hotspot -> start hijack -> start hotspot -> verify
rem ============================================================
title Captive Start
cd /d "%~dp0"

echo [1/4] Stop hotspot if running (release UDP 53) ...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0stop-hotspot-soft.ps1"

echo [2/4] Start DNS 53 + HTTPS 443 hijack (background) ...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0kill-hijack.ps1"
if not exist "%~dp0logs" mkdir "%~dp0logs"
start "" /min cmd /c "node "%~dp0hotspot-redirect.js" >> "%~dp0logs\service.log" 2>&1"
ping -n 4 127.0.0.1 >nul

echo [3/4] Turn on mobile hotspot ...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-hotspot.ps1" -Verbose
ping -n 5 127.0.0.1 >nul

echo [4/4] Verify ...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0verify-captive.ps1"

echo.
echo Done. Phone: connect hotspot "mopen" -^> open https://spark.changyan.com
echo Log: logs\service.log
pause
