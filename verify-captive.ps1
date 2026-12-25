# Verify the captive chain: ports, hotspot gateway, reader 9110,
# ClassStudy resource DNS hijack, 80 plaintext replacement, 443 SNI passthrough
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
  $a = (Resolve-DnsName bj.download.cycore.cn -Server 192.168.137.1 -Type A -ErrorAction Stop |
    Where-Object { $_.IPAddress }).IPAddress
  if ($a -contains '192.168.137.1') {
    Write-Host "  [OK] DNS hijack active (bj.download.cycore.cn)"
  } else {
    Write-Host ("  [!!] DNS resolved to " + ($a -join ','))
    $ok = $false
  }
} catch {
  Write-Host "  [!!] DNS query failed"
  $ok = $false
}

$code = & curl.exe -s -o NUL -w "%{http_code}" --max-time 5 -H "Host: bj.download.cycore.cn" "http://127.0.0.1/zhkt/a.jpg" 2>$null
if ($code -eq '200') {
  Write-Host "  [OK] HTTP 80 replacement active (bj.download.cycore.cn /zhkt/a.jpg -> 200)"
} else {
  Write-Host ("  [!!] HTTP 80 replacement failed (code " + $code + ")")
  $ok = $false
}

$code = & curl.exe -s -o NUL -w "%{http_code}" --max-time 10 "https://bj.download.cycore.cn/" --resolve "bj.download.cycore.cn:443:192.168.137.1" 2>$null
if ($code -match '^[1-5]\d\d$') {
  Write-Host ("  [OK] HTTPS 443 SNI passthrough active (real CDN cert verified, code " + $code + ")")
} else {
  Write-Host ("  [!!] HTTPS 443 passthrough failed (code " + $code + ")")
  $ok = $false
}

if ($ok) {
  Write-Host "  == all checks passed =="
} else {
  Write-Host "  == some checks failed, see logs\service.log =="
}
