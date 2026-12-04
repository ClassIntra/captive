# Captive auto-start at logon (runs from user's Startup folder, no admin needed).
# Headless: all output goes to logs\autostart.log, never pauses.
$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$log = Join-Path $root 'logs\autostart.log'
if (-not (Test-Path (Join-Path $root 'logs'))) { New-Item -ItemType Directory -Path (Join-Path $root 'logs') | Out-Null }

try {
  if ((Test-Path $log) -and ((Get-Item $log).Length -gt 200KB)) {
    Move-Item -Force $log ($log + '.old')
  }
} catch {}

"===== autostart $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') =====" | Add-Content -Path $log

# Give the network stack a moment after logon before starting the hotspot
Start-Sleep -Seconds 15

# Reader first (9110 must be up before the hijack proxies to it), then
# release UDP 53 and clear any stale hijack process.
foreach ($f in @('ensure-web.ps1', 'stop-hotspot-soft.ps1', 'kill-hijack.ps1')) {
  & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $root $f) 2>&1 | Add-Content -Path $log
}

# Hijack process first (must own UDP 53 before ICS starts)
Start-Process -FilePath 'cmd.exe' -ArgumentList '/c', "node `"$root\hotspot-redirect.js`" >> `"$root\logs\service.log`" 2>&1" -WindowStyle Hidden
Start-Sleep -Seconds 4

& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $root 'start-hotspot.ps1') -Verbose 2>&1 | Add-Content -Path $log
Start-Sleep -Seconds 5

& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $root 'verify-captive.ps1') 2>&1 | Add-Content -Path $log
