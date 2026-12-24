param(
    [string]$BaseDir = $PSScriptRoot
)

# ============================================================
# 热点看门狗（18i，免管理员）
#   循环检查：劫持是否还持着 53/443；热点是否还在线。
#   - 劫持挂了：整套重新拉起（start-hotspot-redirect.bat --silent）。
#   - 只有热点掉了（劫持还在）：只补开热点，不动劫持，不打断在线设备。
# ============================================================

$ErrorActionPreference = 'SilentlyContinue'
$logDir = Join-Path $BaseDir 'logs'
$log = Join-Path $logDir 'hotspot-watchdog.log'
$lock = Join-Path $BaseDir 'hotspot-watchdog.lock'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null

# 单实例锁（避免重复启动多个 watchdog）
try {
    $lockStream = [System.IO.File]::Open($lock, [System.IO.FileMode]::CreateNew, [System.IO.FileAccess]::Write, [System.IO.FileShare]::None)
    $lockStream.WriteByte(0)
    $lockStream.Flush()
} catch {
    exit 0
}

function Write-HotspotWatchdogLog {
    param([string]$Message)
    Add-Content -LiteralPath $log -Value ("[{0}] {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Message)
}

function Get-OwnerOfPort {
    param([int]$Port, [string]$Proto)
    if ($Proto -eq 'tcp') {
        $lines = netstat.exe -ano -p tcp 2>$null | Select-String ("[:.]" + $Port + "\s") | Where-Object { $_.Line -match "\sLISTENING\s" } | ForEach-Object { $_.Line }
    } else {
        $lines = netstat.exe -ano -p udp 2>$null | Select-String ("[:.]" + $Port + "\s") | ForEach-Object { $_.Line }
    }
    foreach ($line in $lines) {
        $parts = ($line.Trim() -split '\s+')
        $owner = $parts[-1]
        if ($owner -match '^\d+$') { return [int]$owner }
    }
    return $null
}

function Get-HijackPid {
    $p53 = Get-OwnerOfPort 53 'udp'
    $p443 = Get-OwnerOfPort 443 'tcp'
    if ($p53 -and $p443 -and $p53 -eq $p443) {
        $proc = Get-Process -Id $p53 -ErrorAction SilentlyContinue
        if ($proc -and $proc.CommandLine -like '*hotspot-redirect.js*') { return $p53 }
    }
    return $null
}

function Test-HotspotOnline {
    foreach ($nic in [System.Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces()) {
        if ($nic.OperationalStatus -ne 'Up') { continue }
        foreach ($addr in $nic.GetIPProperties().UnicastAddresses) {
            if ($addr.Address.IPAddressToString -like '192.168.137.*') { return $true }
        }
    }
    return $false
}

function Start-HotspotOnly {
    Write-HotspotWatchdogLog 'Hotspot offline while hijack is up; starting hotspot only.'
    Start-Process -FilePath 'powershell.exe' -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$BaseDir\start-hotspot.ps1`"" -WorkingDirectory $BaseDir -WindowStyle Hidden -Wait
}

function Start-FullStack {
    Write-HotspotWatchdogLog 'Hijack not holding 53/443; starting full stack.'
    Start-Process -FilePath 'cmd.exe' -ArgumentList '/d', '/c', "`"$BaseDir\start-hotspot-redirect.bat`" --silent" -WorkingDirectory $BaseDir -WindowStyle Hidden
}

$last = [datetime]::MinValue
$cooldown = [timespan]::FromSeconds(90)

Write-HotspotWatchdogLog 'Hotspot watchdog started.'

while ($true) {
    try {
        $hijack = Get-HijackPid
        if (-not $hijack) {
            if (((Get-Date) - $last) -ge $cooldown) {
                $last = Get-Date
                Start-FullStack
            }
        } else {
            if (-not (Test-HotspotOnline)) {
                Start-HotspotOnly
            }
        }
    } catch {
        Write-HotspotWatchdogLog "watchdog error: $_"
    }
    Start-Sleep -Seconds 15
}