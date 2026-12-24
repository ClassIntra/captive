@echo off
setlocal
title Stop Hotspot Redirect Service
echo.
echo ================================================
echo   Stop Hotspot HTTPS Redirect Service
echo ================================================
echo.

:: Check admin privileges
net session >nul 2>&1
if %errorlevel% neq 0 (
    echo [ERROR] This script requires Administrator privileges!
    echo         Right-click this file -^> "Run as administrator"
    pause
    exit /b 1
)

echo [1/3] Stopping redirect service process...
echo.

:: Tell the watchdog not to restart the service while stopping it
echo stop>"%~dp0watchdog.stop"
echo   [OK] Watchdog stop signal created

schtasks /end /tn "IR_Hotspot_Redirect" >nul 2>&1
schtasks /end /tn "IR_Hotspot_Redirect_Recovery" >nul 2>&1

:: FIXED 2026-09-30. The previous wmic-based kill never worked: wmic emits
:: CRCRLF, so the captured PID carried a trailing CR and
:: "taskkill /pid <pid><CR>" matched no process. The service kept running
:: while the script reported success. PowerShell avoids that trap.
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$p=@(Get-CimInstance Win32_Process -Filter \"name='node.exe'\" | Where-Object { $_.CommandLine -like '*hotspot-redirect.js*' }); if($p.Count -eq 0){ Write-Host '  [INFO] No running hotspot-redirect.js process found' } else { foreach($x in $p){ Write-Host ('  [OK] Stopping node.exe PID ' + $x.ProcessId); Stop-Process -Id $x.ProcessId -Force -ErrorAction SilentlyContinue } }"

:: Remove stale PID file if exists
if exist "%~dp0service.pid" (
    del "%~dp0service.pid" 2>nul
)

echo.
echo [2/3] Cleaning firewall rules...
netsh advfirewall firewall delete rule name="Hotspot DNS Redirect" >nul 2>&1
netsh advfirewall firewall delete rule name="Hotspot HTTPS Redirect" >nul 2>&1
echo   [OK] Firewall rules removed

echo.
echo [3/3] Cleaning up watchdog lock...
del "%~dp0watchdog.lock" 2>nul
echo   [OK] Done

echo.
echo ================================================
echo   Service stopped.
echo ================================================
echo.
echo   NOTE: boot auto-start is still installed, so the service
echo   WILL come back on the next system restart.
echo   To remove auto-start too, run uninstall-auto-start.bat (as admin).
echo.
echo   To restart now: run start-hotspot-redirect.bat (as admin)
echo.
pause
