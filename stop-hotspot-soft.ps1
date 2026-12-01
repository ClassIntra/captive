# Soft-stop the mobile hotspot (WinRT API, no admin needed); no-op when off
Add-Type -AssemblyName System.Runtime.WindowsRuntime | Out-Null
try {
  $profile = [Windows.Networking.Connectivity.NetworkInformation,Windows.Networking.Connectivity,ContentType=WindowsRuntime]::GetInternetConnectionProfile()
  if (-not $profile) { Write-Host "  no active connection profile, skip"; exit 0 }
  $m = [Windows.Networking.NetworkOperators.NetworkOperatorTetheringManager,Windows.Networking.NetworkOperators,ContentType=WindowsRuntime]::CreateFromConnectionProfile($profile)
  if ($m.TetheringOperationalState -ne 'On') { Write-Host "  hotspot already off"; exit 0 }
  $op = $m.StopTetheringAsync()
  $t = 0
  while ($op.Status -eq [Windows.Foundation.AsyncStatus]::Started -and $t -lt 30) { Start-Sleep -Seconds 1; $t++ }
  # Wait for ICS to release UDP 53 (up to 10s)
  for ($i = 0; $i -lt 10; $i++) {
    Start-Sleep -Seconds 1
    if (-not (Get-NetUDPEndpoint -LocalPort 53 -ErrorAction SilentlyContinue)) { break }
  }
  $busy = Get-NetUDPEndpoint -LocalPort 53 -ErrorAction SilentlyContinue
  if ($busy) { Write-Host "  hotspot off, but UDP 53 still busy" }
  else { Write-Host "  hotspot off, UDP 53 released" }
} catch {
  Write-Host "  stop hotspot failed: $($_.Exception.Message)"
  exit 1
}
