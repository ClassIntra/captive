# Verify the captive chain: ports, hotspot gateway, reader 9110, DNS hijack, HTTPS page
$ok = $true

$dns = (Get-NetUDPEndpoint -LocalPort 53 -ErrorAction SilentlyContinue).OwningProcess | Select-Object -Unique
$tls = (Get-NetTCPConnection -LocalPort 443 -State Listen -ErrorAction SilentlyContinue).OwningProcess | Select-Object -Unique

if ($dns -and $tls -and ($dns -join ',') -eq ($tls -join ',')) {
  Write-Host ("  [OK] hijack process PID=" + ($dns -join ',') + " holds 53 + 443")
} else {
  Write-Host ("  [!!] port problem: 53=" + ($dns -join ',') + " 443=" + ($tls -join ','))
  $ok = $false
}

$ip = (Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
  Where-Object { $_.IPAddress -like '192.168.137.*' }).IPAddress
if ($ip) {
  Write-Host ("  [OK] hotspot gateway " + ($ip -join ','))
} else {
  Write-Host "  [!!] hotspot adapter not ready"
  $ok = $false
}

$code = & curl.exe -s -o NUL -w "%{http_code}" --max-time 5 "http://127.0.0.1:9110/" 2>$null
if ($code -eq '200') {
  Write-Host "  [OK] reader 9110 is up"
} else {
  Write-Host ("  [!!] reader 9110 down (code " + $code + "), run ensure-web.ps1")
  $ok = $false
}

try {
  $a = (Resolve-DnsName spark.changyan.com -Server 192.168.137.1 -Type A -ErrorAction Stop |
    Where-Object { $_.IPAddress }).IPAddress
  if ($a -contains '192.168.137.1') {
    Write-Host "  [OK] DNS hijack active"
  } else {
    Write-Host ("  [!!] DNS resolved to " + ($a -join ','))
    $ok = $false
  }
} catch {
  Write-Host "  [!!] DNS query failed"
  $ok = $false
}

$body = curl.exe -sk --max-time 10 "https://spark.changyan.com/" --resolve "spark.changyan.com:443:192.168.137.1" 2>$null
if ($body -match 'autoRefreshOnce|jumpFrameUrl') {
  Write-Host "  [OK] HTTPS 443 serves the reader page"
} else {
  Write-Host "  [!!] HTTPS 443 did not return the reader page"
  $ok = $false
}

if ($ok) {
  Write-Host "  == all checks passed =="
} else {
  Write-Host "  == some checks failed, see logs\service.log =="
}
