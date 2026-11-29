@echo off
setlocal
:: ============================================================
:: Captive 一键启动（无需管理员）
::   顺序很关键：必须先让 node 绑住 UDP 53，再开热点 ——
::   否则 Windows ICS 的 DNS 代理会抢走 53，DNS 劫持失效。
::   步骤：关热点(释放53) → 起劫持进程(53/443/80) → 再开热点 → 验证
:: ============================================================
title Captive 启动
cd /d "%~dp0"

echo [1/4] 若热点开着，先关掉以释放 UDP 53 ...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0stop-hotspot-soft.ps1"

echo [2/4] 启动 DNS 53 + HTTPS 443 劫持进程（后台）...
powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -like '*hotspot-redirect.js*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"
if not exist "%~dp0logs" mkdir "%~dp0logs"
start "" /min cmd /c "node "%~dp0hotspot-redirect.js" >> "%~dp0logs\service.log" 2>&1"
timeout /t 3 /nobreak >nul

echo [3/4] 打开移动热点 ...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-hotspot.ps1" -Verbose
timeout /t 4 /nobreak >nul

echo [4/4] 验证 ...
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$dns = (Get-NetUDPEndpoint -LocalPort 53 -ErrorAction SilentlyContinue).OwningProcess;" ^
  "$tls = (Get-NetTCPConnection -LocalPort 443 -State Listen -ErrorAction SilentlyContinue).OwningProcess;" ^
  "if ($dns -and $dns -eq $tls) { Write-Host ('  [OK] 劫持进程 PID=' + $dns + '（53+443 同进程）') } else { Write-Host ('  [!!] 端口异常 53=' + ($dns -join ',') + ' 443=' + ($tls -join ',')) };" ^
  "$ip = (Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -like '192.168.137.*' }).IPAddress;" ^
  "if ($ip) { Write-Host ('  [OK] 热点网关 ' + $ip) } else { Write-Host '  [!!] 热点网卡未就绪' };" ^
  "try { $a = (Resolve-DnsName spark.changyan.com -Server 192.168.137.1 -Type A -ErrorAction Stop | Where-Object { $_.IPAddress }).IPAddress; if ($a -eq '192.168.137.1') { Write-Host '  [OK] DNS 劫持生效' } else { Write-Host ('  [!!] DNS 解析到 ' + ($a -join ',')) } } catch { Write-Host '  [!!] DNS 查询失败' };" ^
  "try { Invoke-WebRequest -Uri ('https://spark.changyan.com/') -Headers @{Host='spark.changyan.com'} -Proxy $null -SkipCertificateCheck -TimeoutSec 10 -UseBasicParsing | Out-Null; Write-Host '  [OK] HTTPS 443 返回页面' } catch { try { curl.exe -sk --max-time 8 'https://spark.changyan.com/' --resolve 'spark.changyan.com:443:192.168.137.1' | Out-Null; if ($LASTEXITCODE -eq 0) { Write-Host '  [OK] HTTPS 443 返回页面' } else { Write-Host '  [!!] HTTPS 验证失败' } } catch { Write-Host '  [!!] HTTPS 验证失败' } }"

echo.
echo 完成。手机连热点 mopen → 打开 https://spark.changyan.com（接受自签证书）。
echo 日志: logs\service.log   停止: stop-hotspot-redirect.bat（管理员）
pause
