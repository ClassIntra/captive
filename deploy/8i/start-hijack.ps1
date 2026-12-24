# Start the hijack node detached, with stdout/stderr redirected to files.
$node = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
if (-not $node) { $node = 'C:\Program Files\nodejs\node.exe' }
$script = Join-Path $PSScriptRoot 'hotspot-redirect.js'
$logDir = Join-Path $PSScriptRoot 'logs'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null

$out = Join-Path $logDir 'hijack.out.log'
$err = Join-Path $logDir 'hijack.err.log'
Add-Content -LiteralPath (Join-Path $logDir 'launcher.log') -Value ("[{0}] launching {1} {2}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $node, $script)

Start-Process -FilePath $node -ArgumentList "`"$script`"" -WorkingDirectory $PSScriptRoot `
    -WindowStyle Hidden -RedirectStandardOutput $out -RedirectStandardError $err
Write-Host '  hijack launcher started'