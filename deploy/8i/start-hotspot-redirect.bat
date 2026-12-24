@echo off
rem Thin launcher: all logic lives in start-captive.ps1
setlocal
cd /d "%~dp0"
if /i "%~1"=="--silent" goto :silent

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-captive.ps1"
echo.
pause
exit /b 0

:silent
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-captive.ps1" -Silent
exit /b 0