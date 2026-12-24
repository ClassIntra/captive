# Restart the captive stack on this host and verify it.
# The stack is supervised by the scheduled task IR_Hotspot_Redirect
# (boot trigger, highest privileges), which runs watchdog.ps1.
$taskName = 'IR_Hotspot_Redirect'

$id = [Security.Principal.WindowsIdentity]::GetCurrent()
$pr = New-Object Security.Principal.WindowsPrincipal($id)
if (-not $pr.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Write-Host '[!!] Administrator privileges are required.' -ForegroundColor Red
  exit 1
}

Write-Host '[*] Stopping scheduled task...'
schtasks /end /tn $taskName | Out-Null
Start-Sleep -Seconds 2

# The task kill can leave a stale watchdog lock behind.
$lock = Join-Path $PSScriptRoot 'watchdog.lock'
if (Test-Path -LiteralPath $lock) { Remove-Item -LiteralPath $lock -Force -ErrorAction SilentlyContinue }

Write-Host '[*] Starting scheduled task...'
schtasks /run /tn $taskName | Out-Null
Start-Sleep -Seconds 20

& (Join-Path $PSScriptRoot 'verify-captive.ps1')