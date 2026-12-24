# Verify the captive chain on this host: ports, hotspot gateway, reader 9110,
# reader site override, DNS hijack, HTTPS page, and the local ClassIntra site.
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

$page = curl.exe -s --max-time 5 "http://127.0.0.1:9110/" 2>$null
if ($LASTEXITCODE -eq 0 -and $page -match 'autoRefreshOnce') {
  Write-Host "  [OK] reader 9110 is up"
} else {
  Write-Host "  [!!] reader 9110 down, restart the IR_Hotspot_Redirect task"
  $ok = $false
}

$siteLine = ($page -split "`n" | Where-Object { $_ -match 'const DEFAULT_SITE' } | Select-Object -First 1)
if ($siteLine) {
  Write-Host ("  [i] reader jumps to: " + $siteLine.Trim())
  if ($siteLine -match '192-168-40-69') {
    Write-Host "  [OK] reader site points at this host (.69)"
  } else {
    Write-Host "  [!!] reader site is not this host's LAN IP (check reader.config.json)"
    $ok = $false
  }
} else {
  Write-Host "  [!!] reader page has no DEFAULT_SITE line"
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

$ci = & curl.exe -s -o NUL -w "%{http_code}" --max-time 5 "http://192.168.40.69:9001/" 2>$null
if ($ci -eq '200' -or $ci -eq '302') {
  Write-Host ("  [OK] ClassIntra site on 9001 (code " + $ci + ")")
} else {
  Write-Host ("  [!!] ClassIntra site on 9001 returned " + $ci)
  $ok = $false
}

if ($ok) {
  Write-Host "  == all checks passed =="
} else {
  Write-Host "  == some checks failed, see logs\watchdog.log and logs\service.log =="
}