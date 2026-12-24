# Kill any existing hijack node process (silent when none)
$procs = Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Where-Object { $_.CommandLine -like '*hotspot-redirect.js*' }
if ($procs) {
  $procs | ForEach-Object {
    Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
    Write-Host ("  killed old hijack PID=" + $_.ProcessId)
  }
  Start-Sleep -Seconds 1
} else {
  Write-Host "  no old hijack process"
}
