# 软关闭热点（WinRT API，无需管理员）；热点没开时静默跳过
Add-Type -AssemblyName System.Runtime.WindowsRuntime | Out-Null
try {
  $profile = [Windows.Networking.Connectivity.NetworkInformation,Windows.Networking.Connectivity,ContentType=WindowsRuntime]::GetInternetConnectionProfile()
  if (-not $profile) { Write-Host "  无活动网络连接，跳过"; exit 0 }
  $m = [Windows.Networking.NetworkOperators.NetworkOperatorTetheringManager,Windows.Networking.NetworkOperators,ContentType=WindowsRuntime]::CreateFromConnectionProfile($profile)
  if ($m.TetheringOperationalState -ne 'On') { Write-Host "  热点本来就关着"; exit 0 }
  $op = $m.StopTetheringAsync()
  $t = 0
  while ($op.Status -eq [Windows.Foundation.AsyncStatus]::Started -and $t -lt 30) { Start-Sleep -Seconds 1; $t++ }
  # 等 ICS 释放 UDP 53（最多 10 秒）
  for ($i = 0; $i -lt 10; $i++) {
    Start-Sleep -Seconds 1
    if (-not (Get-NetUDPEndpoint -LocalPort 53 -ErrorAction SilentlyContinue)) { break }
  }
  Write-Host ("  热点已关闭，UDP 53 " + ($(if (Get-NetUDPEndpoint -LocalPort 53 -ErrorAction SilentlyContinue) { '仍被占用' } else { '已释放' })))
} catch {
  Write-Host "  关闭热点失败: $($_.Exception.Message)"
  exit 1
}
