# 8i（八班）部署包

8i 机器：`192.168.40.69`（校园网）/ `100.115.93.90`（Tailscale），登录用户 `iflytek`，SSH 部署账号 `cideploy`（管理员提权）。

本目录是 8i 上 `C:\Users\iflytek\Documents\captive-main` 的当前内容（与 18i 的 IR 目录结构不同：8i 用**计划任务 + watchdog**，不需要登录）。

## 运行结构

| 组件 | 说明 |
| --- | --- |
| 计划任务 `IR_Hotspot_Redirect` | 开机触发、最高权限，跑 `watchdog.ps1`，是 8i 的唯一入口 |
| `watchdog.ps1` | 常驻循环：保证 9110 阅读器在线；热点掉线只重启热点；劫持挂掉才整体重启 |
| `start-hotspot-redirect.bat` | 薄壳，`--silent` 时调 `start-captive.ps1`（watchdog 用它拉起整套） |
| `start-captive.ps1` | 主流程：关热点 → 释放 UDP 53 → 杀旧劫持 → 起 node → 开热点 |
| `start-hijack.ps1` | 后台起 `hotspot-redirect.js`，输出写 `logs\hijack.out.log` |
| `hotspot-redirect.js` | 与 18i 同一份：DNS 53 劫持 + 443 TLS 反代到 `localhost:9110` |
| `web-server.js` + `reader.config.json` | 9110 阅读器；`site: "auto"` 时按本机 LAN IP 生成 `http://192-168-40-69.nip.io:9001`，**不改 index.html**（ClassIntra 是 Syncthing receiveonly，会被 18i 覆盖） |
| `verify-captive.ps1` | 八项自检（端口/热点/9110/站点/DNS/HTTPS/ClassIntra） |
| `restart-captive.ps1` | 手动重启：结束并重跑计划任务后自检 |

## 关键约束（踩过的坑）

1. **顺序**：必须先让 node 绑住 UDP 53，再开热点；否则 Windows ICS（SharedAccess）抢走 53。
2. **不要无条件 `sc stop SharedAccess`**：热点会一起被关掉。只在软关热点后 53 仍被占用时才停。
3. **计划任务会话里 WMI/CIM 会间歇失败**（`Get-CimInstance` 返回空、`Get-NetTCPConnection` 失效、`TcpClient` 连本地端口报假失败）。健康检查一律用 `netstat -ano` + `Get-Process`。
4. **不要用 `call :label` + `exit /b` 组织 bat**：`exit /b` 会提前结束整个批处理（本项目实际踩到，`:starthotspot` 从没执行）。逻辑都放 PowerShell。
5. **9110 阅读器不受热点影响**，watchdog 独立守护，不要随热点重启而重启。
6. **8i 上绝不能 `pm2 save`**（会把 CampusBili 带进开机自启）。

## 常用操作

```powershell
# 自检
powershell -ExecutionPolicy Bypass -File C:\Users\iflytek\Documents\captive-main\verify-captive.ps1

# 手动重启整套（管理员）
powershell -ExecutionPolicy Bypass -File C:\Users\iflytek\Documents\captive-main\restart-captive.ps1

# 看日志
Get-Content C:\Users\iflytek\Documents\captive-main\logs\watchdog.log -Tail 20
Get-Content C:\Users\iflytek\Documents\captive-main\logs\service.log -Tail 30
Get-Content C:\Users\iflytek\Documents\captive-main\logs\hijack.out.log -Tail 20
```

## 回滚

旧版备份在 `C:\Users\iflytek\Documents\captive-main.bak-20261210`（部署前快照，含旧 `hotspot-redirect.js` 直连 9001 的版本）。
