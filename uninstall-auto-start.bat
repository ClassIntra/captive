@echo off
setlocal
title Uninstall Auto-Start - Hotspot Redirect
echo.
echo ================================================
echo   Uninstall Auto-Start - Hotspot HTTPS Redirect
echo ================================================
echo.

:: Request Administrator privileges (same behaviour as install-auto-start.bat)
net session >nul 2>&1
if %errorlevel% neq 0 (
    echo Requesting Administrator privileges...
    powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "Start-Process -FilePath 'cmd.exe' -ArgumentList '/d','/c','\"%~f0\"' -Verb RunAs"
    exit /b 0
)

set "SCRIPT_DIR=%~dp0"
set TASK_NAME=IR_Hotspot_Redirect

:: Tell the watchdog to stop before removing the scheduled task
echo stop>"%SCRIPT_DIR%watchdog.stop"
echo   [OK] Watchdog stop signal created

echo.
echo [1/4] Ending running scheduled task instance...
schtasks /end /tn "%TASK_NAME%" >nul 2>&1
schtasks /end /tn "IR_Hotspot_Redirect_Recovery" >nul 2>&1
echo   [OK] Task instance ended (if it was running)

echo.
echo [2/4] Stopping the hotspot-redirect service process...
:: FIXED 2026-09-30. The previous wmic-based loop was broken twice:
::   (a) it used !PID! without "setlocal enabledelayedexpansion", so the
::       variable was never expanded and taskkill got the literal "!PID!";
::   (b) wmic emits CRCRLF, so a captured PID carried a trailing CR and
::       "taskkill /pid <pid><CR>" matched no process.
:: Either way the node process survived while the script printed [OK].
:: PowerShell avoids both traps.
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$p=@(Get-CimInstance Win32_Process -Filter \"name='node.exe'\" | Where-Object { $_.CommandLine -like '*hotspot-redirect.js*' }); if($p.Count -eq 0){ Write-Host '  [INFO] No running service found' } else { foreach($x in $p){ Write-Host ('  [OK] Stopping node.exe PID ' + $x.ProcessId); Stop-Process -Id $x.ProcessId -Force -ErrorAction SilentlyContinue } }"

echo.
echo [3/4] Removing boot auto-start...
schtasks /delete /tn "%TASK_NAME%" /f >nul 2>&1
schtasks /delete /tn "IR_Hotspot_Redirect_Recovery" /f >nul 2>&1
if %errorlevel% equ 0 (
    echo   [OK] Task "%TASK_NAME%" deleted
) else (
    echo   [INFO] Task "%TASK_NAME%" not found
)

echo.
echo [4/4] Cleaning firewall rules and stale watchdog lock...
netsh advfirewall firewall delete rule name="Hotspot DNS Redirect" >nul 2>&1
netsh advfirewall firewall delete rule name="Hotspot HTTPS Redirect" >nul 2>&1
echo   [OK] Firewall rules removed
:: schtasks /end force-terminates the watchdog, so its finally-block never runs
:: and a stale watchdog.lock is left behind. Remove it here.
del "%~dp0watchdog.lock" >nul 2>&1
if exist "%~dp0watchdog.lock" (
    echo   [WARN] watchdog.lock still present
) else (
    echo   [OK] Stale watchdog.lock removed
)

echo.
echo ================================================
echo   Uninstall complete!
echo ================================================
echo.
echo   - Service process stopped (if it was running)
echo   - Boot auto-start removed (scheduled task deleted)
echo   - Firewall rules removed
echo   - watchdog.stop left in place so nothing re-launches it
echo.
echo   To restore later:
echo     1) install-auto-start.bat   (as admin)
echo     2) start-hotspot-redirect.bat (as admin, or just reboot)
echo.
pause
