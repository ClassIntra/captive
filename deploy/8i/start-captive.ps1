param(
    [switch]$Silent,
    [string]$BaseDir = $PSScriptRoot
)

$ErrorActionPreference = 'Continue'
$logDir = Join-Path $BaseDir 'logs'
$log = Join-Path $logDir 'service.log'
$lockFile = Join-Path $logDir 'starting.lock'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null

function Write-Log {
    param([string]$Message)
    $line = ("[{0}] {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Message)
    if ($Silent) {
        try { Add-Content -LiteralPath $log -Value $line -ErrorAction Stop } catch { }
    } else {
        Write-Host $Message
    }
}

# --- no WMI: netstat + Get-Process are reliable from a scheduled task -------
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

function Stop-OwnNode {
    param([int]$Port, [string]$Proto = 'tcp', [string]$Label = '')
    $owner = Get-PortOwner $Port $Proto
    if (-not $owner) { return }
    $proc = Get-Process -Id $owner -ErrorAction SilentlyContinue
    if ($proc -and $proc.ProcessName -eq 'node') {
        Write-Log ("killing old hijack PID=" + $owner + " (" + $Label + ")")
        Stop-Process -Id $owner -Force -ErrorAction SilentlyContinue
        Start-Sleep -Seconds 1
    } elseif ($proc) {
        Write-Log ("port " + $Port + " is held by " + $proc.ProcessName + " (PID " + $owner + "), leaving it")
    }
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

function Test-Udp53Busy {
    $c = New-Object System.Net.Sockets.UdpClient
    try {
        $c.Client.ExclusiveAddressUse = $true
        $c.Client.Bind((New-Object System.Net.IPEndPoint([System.Net.IPAddress]::Any, 53)))
        return $false
    } catch {
        return $true
    } finally {
        $c.Close()
    }
}

Set-Content -LiteralPath $lockFile -Value (Get-Date -Format 'yyyy-MM-dd HH:mm:ss')

try {
    Write-Log ('--- start-captive begin (silent=' + $Silent + ') ---')

    # 1. Hotspot off first, so ICS releases UDP 53.
    if (Test-HotspotAdapter) {
        Write-Log 'stopping hotspot'
        & (Join-Path $BaseDir 'stop-hotspot-soft.ps1') 2>&1 | ForEach-Object { Write-Log ("  " + $_) }
    }

    # 2. Free UDP 53 (stop ICS only if it still holds the port).
    if (Test-Udp53Busy) {
        Write-Log 'UDP 53 is busy, stopping SharedAccess'
        & sc.exe stop SharedAccess | Out-Null
        for ($i = 0; $i -lt 20 -and (Test-Udp53Busy); $i++) { Start-Sleep -Seconds 1 }
    }
    if (Test-Udp53Busy) { Write-Log 'WARN: UDP 53 is still busy' } else { Write-Log 'UDP 53 is free' }

    # 3. Replace any old hijack process (owner of 443/53), then start the new one.
    Stop-OwnNode 443 'tcp' 'old 443'
    Stop-OwnNode 53 'udp' 'old 53'

    & (Join-Path $BaseDir 'start-hijack.ps1') 2>&1 | ForEach-Object { Write-Log ("  " + $_) }
    for ($i = 0; $i -lt 25; $i++) {
        if (Get-PortOwner 443 'tcp') { break }
        Start-Sleep -Seconds 1
    }
    if (Get-PortOwner 443 'tcp') { Write-Log 'hijack is listening on 443' } else { Write-Log 'WARN: hijack did not open 443' }

    # 4. Hotspot on (node already owns 53, so ICS cannot steal it).
    Write-Log 'starting hotspot'
    & (Join-Path $BaseDir 'start-hotspot.ps1') -Verbose 2>&1 | ForEach-Object { Write-Log ("  " + $_) }
    for ($i = 0; $i -lt 120 -and -not (Test-HotspotAdapter); $i++) { Start-Sleep -Seconds 1 }
    if (Test-HotspotAdapter) { Write-Log 'hotspot adapter is up' } else { Write-Log 'WARN: hotspot adapter did not come up' }

    # 5. Self check.
    if (-not $Silent) {
        & (Join-Path $BaseDir 'verify-captive.ps1')
    }
    Write-Log '--- start-captive end ---'
} finally {
    Remove-Item -LiteralPath $lockFile -Force -ErrorAction SilentlyContinue
}