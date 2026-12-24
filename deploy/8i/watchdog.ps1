param(
    [string]$BaseDir = $PSScriptRoot
)

$ErrorActionPreference = 'SilentlyContinue'
$batch = Join-Path $BaseDir 'start-hotspot-redirect.bat'
$hotspotScript = Join-Path $BaseDir 'start-hotspot.ps1'
$webScript = Join-Path $BaseDir 'web-server.js'
$stopFlag = Join-Path $BaseDir 'watchdog.stop'
$logDir = Join-Path $BaseDir 'logs'
$log = Join-Path $logDir 'watchdog.log'
$startLock = Join-Path $logDir 'starting.lock'
$lockPath = Join-Path $BaseDir 'watchdog.lock'
$lockStream = $null

# A file handle is more reliable than a named mutex across scheduled-task
# sessions. CreateNew is atomic, so only one watchdog can continue.
try {
    $lockStream = [System.IO.File]::Open($lockPath, [System.IO.FileMode]::CreateNew, [System.IO.FileAccess]::Write, [System.IO.FileShare]::None)
    $lockStream.WriteByte(0)
    $lockStream.Flush()
} catch {
    # A forced termination can leave the marker behind. If the file is not
    # currently locked, remove the stale marker and acquire it once more.
    try {
        $staleStream = [System.IO.File]::Open($lockPath, [System.IO.FileMode]::Open, [System.IO.FileAccess]::ReadWrite, [System.IO.FileShare]::None)
        $staleStream.Dispose()
        Remove-Item -LiteralPath $lockPath -Force -ErrorAction Stop
        $lockStream = [System.IO.File]::Open($lockPath, [System.IO.FileMode]::CreateNew, [System.IO.FileAccess]::Write, [System.IO.FileShare]::None)
        $lockStream.WriteByte(0)
        $lockStream.Flush()
    } catch {
        exit 0
    }
}

New-Item -ItemType Directory -Path $logDir -Force | Out-Null

function Write-WatchdogLog {
    param([string]$Message)
    Add-Content -LiteralPath $log -Value ("[{0}] {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Message)
}

# WMI/CIM calls fail intermittently inside the scheduled-task session, so all
# health checks use netstat + Get-Process instead.
function Get-PortOwner {
    param([int]$Port, [string]$Proto = 'tcp')
    $lines = & netstat.exe -ano -p $Proto 2>$null
    foreach ($line in $lines) {
        if ($line -notmatch ('[:.]' + $Port + '\s')) { continue }
        if ($Proto -eq 'tcp' -and $line -notmatch '\sLISTENING\s') { continue }
        $parts = ($line.Trim() -split '\s+')
        $owner = $parts[-1]
        if ($owner -match '^\d+$') { return [int]$owner }
    }
    return $null
}

function Get-PortOwnerName {
    param([int]$Port, [string]$Proto = 'tcp')
    $owner = Get-PortOwner $Port $Proto
    if (-not $owner) { return '' }
    $proc = Get-Process -Id $owner -ErrorAction SilentlyContinue
    if ($proc) { return $proc.ProcessName }
    return ''
}

function Test-ProxyHealthy {
    if ((Get-PortOwnerName 443 'tcp') -eq 'node') { return $true }
    return $false
}

function Test-HotspotAdapter {
    foreach ($nic in [System.Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces()) {
        if ($nic.OperationalStatus -ne 'Up') { continue }
        foreach ($addr in $nic.GetIPProperties().UnicastAddresses) {
            if ($addr.Address.IPAddressToString -like '192.168.137.*') { return $true }
        }
    }
    return $false
}

function Test-StartupRunning {
    if (-not (Test-Path -LiteralPath $startLock)) { return $false }
    $age = (Get-Date) - (Get-Item -LiteralPath $startLock).LastWriteTime
    if ($age.TotalMinutes -gt 5) {
        Remove-Item -LiteralPath $startLock -Force -ErrorAction SilentlyContinue
        return $false
    }
    return $true
}

function Get-NodePath {
    $cmd = Get-Command node.exe -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    $fallback = 'C:\Program Files\nodejs\node.exe'
    if (Test-Path -LiteralPath $fallback) { return $fallback }
    return 'node.exe'
}

function Stop-ProxyProcesses {
    foreach ($spec in @(@(443, 'tcp'), @(53, 'udp'))) {
        $owner = Get-PortOwner $spec[0] $spec[1]
        if (-not $owner) { continue }
        $proc = Get-Process -Id $owner -ErrorAction SilentlyContinue
        if ($proc -and $proc.ProcessName -eq 'node') {
            Write-WatchdogLog ("Stopping proxy PID " + $owner + ".")
            Stop-Process -Id $owner -Force -ErrorAction SilentlyContinue
        }
    }
    Start-Sleep -Seconds 3
}

function Start-Proxy {
    if (Test-Path -LiteralPath $stopFlag) { return }
    if (Test-StartupRunning) { return }
    Write-WatchdogLog 'Starting hotspot and redirect service.'
    Start-Process -FilePath 'cmd.exe' -ArgumentList '/d', '/c', "`"$batch`" --silent" -WorkingDirectory $BaseDir -WindowStyle Hidden
}

function Start-HotspotOnly {
    Write-WatchdogLog 'Hotspot adapter is down while the proxy is up; starting the hotspot only.'
    Start-Process -FilePath 'powershell.exe' -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$hotspotScript`"" -WorkingDirectory $BaseDir -WindowStyle Hidden -Wait
    if (Test-HotspotAdapter) { Write-WatchdogLog 'Hotspot adapter is back.' } else { Write-WatchdogLog 'Hotspot adapter did not come back.' }
}

function Set-FirewallRules {
    # Clients reach the reader through the 443 proxy, then jump to the local
    # ClassIntra site; allow both from the hotspot subnet only.
    netsh advfirewall firewall delete rule name="Hotspot ClassIntra HTTP" | Out-Null
    netsh advfirewall firewall add rule name="Hotspot ClassIntra HTTP" dir=in action=allow protocol=TCP localport=9001,9110 remoteip=192.168.137.0/24 | Out-Null
}

Write-WatchdogLog 'Watchdog started.'
Set-FirewallRules

$lastStart = [datetime]::MinValue
$lastWebStart = [datetime]::MinValue
$startCooldown = [timespan]::FromSeconds(90)
$webCooldown = [timespan]::FromSeconds(60)
$failStreak = 0

try {
    while (-not (Test-Path -LiteralPath $stopFlag)) {
        # Reader page on 9110 (independent of the hotspot).
        if (-not (Get-PortOwner 9110 'tcp')) {
            if (((Get-Date) - $lastWebStart) -ge $webCooldown) {
                $lastWebStart = Get-Date
                Write-WatchdogLog 'Starting reader web server on 9110.'
                Start-Process -FilePath (Get-NodePath) -ArgumentList "`"$webScript`"" -WorkingDirectory $BaseDir -WindowStyle Hidden
                Start-Sleep -Seconds 2
            }
        }

        # A start-captive.ps1 run owns the stack while its lock file is fresh.
        if (Test-StartupRunning) {
            Start-Sleep -Seconds 10
            continue
        }

        $healthy = Test-ProxyHealthy
        $hotspotUp = Test-HotspotAdapter

        if ($healthy -and $hotspotUp) {
            $failStreak = 0
            Start-Sleep -Seconds 15
            continue
        }

        if ($healthy -and -not $hotspotUp) {
            $failStreak = 0
            Start-HotspotOnly
            Start-Sleep -Seconds 15
            continue
        }

        $failStreak++
        if ($failStreak -ge 2 -and ((Get-Date) - $lastStart) -ge $startCooldown) {
            Write-WatchdogLog ("Proxy is not serving 443 (hotspot adapter up: " + $hotspotUp + ", streak: " + $failStreak + "); restarting the whole stack.")
            Stop-ProxyProcesses
            $lastStart = Get-Date
            $failStreak = 0
            Start-Proxy
            Start-Sleep -Seconds 20
        }

        Start-Sleep -Seconds 15
    }
} finally {
    Write-WatchdogLog 'Watchdog stopped.'
    if ($lockStream) {
        $lockStream.Dispose()
        Remove-Item -LiteralPath $lockPath -Force -ErrorAction SilentlyContinue
    }
}