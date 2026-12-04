# Ensure the reader service (9110, PM2 app "captive-web") is online.
# PM2 comes back empty after a reboot/logon unless apps are resurrected, and
# captive-web is not started by the other Startup scripts - so enforce it here.
#
# Windows PowerShell 5.1 notes:
#   * "pm2 jlist | ConvertFrom-Json" fails (duplicate keys username/USERNAME),
#     so we use "pm2 describe" exit code instead: 0 = app exists, 1 = missing.
#   * The real success signal is 9110 answering 200, not PM2's status text.
$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root

function Test-Reader {
  $code = & curl.exe -s -o NUL -w "%{http_code}" --max-time 2 "http://127.0.0.1:9110/" 2>$null
  return ($code -eq '200')
}

$exists = $false
pm2 describe captive-web 2>&1 | Out-Null
if ($LASTEXITCODE -eq 0) { $exists = $true }

if (-not $exists) {
  Write-Host "  captive-web missing from PM2, starting ..."
  pm2 start web-server.js --name captive-web 2>&1 | Out-Null
} elseif (-not (Test-Reader)) {
  Write-Host "  captive-web present but 9110 not answering, restarting ..."
  pm2 restart captive-web 2>&1 | Out-Null
} else {
  Write-Host "  captive-web already serving 9110"
}
pm2 save 2>&1 | Out-Null

# Wait for 9110 to answer (up to 10s)
$up = $false
for ($i = 0; $i -lt 10; $i++) {
  if (Test-Reader) { $up = $true; break }
  Start-Sleep -Seconds 1
}
if ($up) { Write-Host "  [OK] reader 9110 is up" }
else { Write-Host "  [!!] reader 9110 not responding (see pm2 logs captive-web)" }
