@echo off
setlocal
rem ============================================================
rem  Captive one-click start (no admin required)
rem  Order matters: node MUST bind UDP 53 BEFORE the hotspot
rem  starts, otherwise Windows ICS DNS proxy grabs port 53.
rem  Steps: ensure reader -> stop hotspot -> start hijack
rem         -> start hotspot -> verify
rem ============================================================
title Captive Start
cd /d "%~dp0"

echo [1/5] Ensure reader service (9110) is online ...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0ensure-web.ps1"

echo [2/5] Stop hotspot if running (release UDP 53) ...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0stop-hotspot-soft.ps1"

echo [3/5] Start DNS 53 + HTTPS 443 hijack (background) ...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0kill-hijack.ps1"
if not exist "%~dp0logs" mkdir "%~dp0logs"
start "" /min cmd /c "node "%~dp0hotspot-redirect.js" >> "%~dp0logs\service.log" 2>&1"
ping -n 4 127.0.0.1 >nul

echo [4/5] Turn on mobile hotspot ...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-hotspot.ps1" -Verbose
ping -n 5 127.0.0.1 >nul

echo [5/5] Verify ...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0verify-captive.ps1"

echo.
echo Done. ClassStudy resources use 80 replacement; reader: http://192.168.137.1:9110
echo Log: logs\service.log
pause
