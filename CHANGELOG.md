# 更新日志

本项目的所有重要变更都会记录在此。

格式基于 [Keep a Changelog](https://keepachangelog.com/)。

## [1.0.0] - 2026-09-01

### 新增
- DNS 服务器（UDP 53）拦截指定域名
- HTTPS 反向代理（TCP 443）+ TLS 终止
- WebSocket 升级代理
- 看门狗自动崩溃恢复
- 热点状态监控与自动重启
- 静默后台模式（计划任务）
- 每分钟恢复任务作为备用看门狗
- 开机自启动安装/卸载脚本
- 可配置拦截域名
- 防火墙规则自动管理
- 优雅停止与完整清理

## [Unreleased]

### 新增
- 9110 静态阅读器页面服务（`web-server.js`，PM2 `captive-web` 托管）
- 9110 服务自愈 `ensure-web.ps1`：PM2 守护进程重启后 `captive-web` 会从空列表里消失
  （历史上已丢过多次，导致 HTTPS 443 劫持无上游可转发），该脚本检测到缺失或
  9110 无响应时自动拉起并 `pm2 save` 持久化；已挂进登录自启 `autostart-task.ps1`
  和一键脚本 `start-captive.bat` 的第一步，`verify-captive.ps1` 同步新增 9110 直检项
- 一键启动脚本 `start-captive.bat`：按「关热点 → node 绑 53/443 → 再开热点」的正确顺序
  拉起整套劫持（顺序错了 Windows ICS 的 DNS 代理会抢走 UDP 53），并自动做四项验证；
  配套 `stop-hotspot-soft.ps1` 用 WinRT API 软关热点，全程不需要管理员权限
- 全屏 iframe 隐形跳转：`t<端口>-<主机>` 跳转子域按 SNI 反代回原站，并剥掉
  `X-Frame-Options` / CSP `frame-ancestors`，解决 https 页面嵌 http 目标的混合内容拦截
- 跳转 HTML 中注入的 `window.__WS_PORT__` 改写为 `443`，WebSocket 升级经 443 反代、
  端口回退 `+1000`（ClassIntra 9001 → 10001），iframe 内实时功能可用
- 阅读器加载完成后自动刷新一次：绕开 WebView/代理缓存拿到最新页面与远端配置。
  只刷一次（URL 带 `_auto=1` 防死循环），已点进目标站、抽屉打开或用户已开始
  交互时自动放弃，不打断使用
- `web-server.js` 支持 `reader.config.json`（`html` / `site` / `sitePort`）：`site` 为
  `auto` 时按本机 LAN IP 生成 `http://<ip>.nip.io:<port>` 跳转站点，多台机器共用同一份
  Syncthing 同步的 `index.html`，不必改阅读器文件
- 8i（八班）部署包 `deploy/8i/`：沿用计划任务 + watchdog，但健康检查改用 `netstat`
  （计划任务会话里 `Get-CimInstance` / `Get-NetTCPConnection` / `TcpClient` 都会假失败），
  启动逻辑整体移到 `start-captive.ps1`（bat 里 `call :label` + `exit /b` 会提前结束整个批处理）
- 下载域名改写与 80 端口文件分发：`readerHosts` 把 `bj.download.cycore.cn` 等下载域名的任意路径改写成 `/` 转发到阅读器首页；TCP 80 提供 `downloads/` 列表与附件下载（仅限回环与热点子网），`?json=1` 供阅读器轮询；`logForwardedQueries` 默认关闭，排查时再打开未命中查询日志
- 80 端口资源替换补 `.flv`：加入 `MIME` 与 `EXT_FAMILY.video`，命中 `.flv` 时没有 `_replace.flv` 会回退到 `_replace.mp4`
- 443 端口按 SNI 透传下载域名（`passthroughHosts`，默认 `bj.download.cycore.cn` / `download.cycore.cn`）：从 ClientHello 解析 SNI，命中即原样转发到真实 CDN（上游 DNS `223.5.5.5` 解析），不做 TLS 终止。现场平板装不了 CA，严格 TLS 的下载被本地证书拦截就是 `certificate unknown`、弹「资源预览失败」；透传后 HTTPS 资源能正常加载，80 端口明文资源替换继续生效
  - 2026-12-25 现场验证：平板（`192.168.137.129`）点开原图时日志为 `[PASS] bj.download.cycore.cn -> 117.66.33.167:443`，`bj.download` 的 `[TLS-FAIL]` 归零，原图正常显示、不再弹预览失败
- 班级资料 App 6.0.1.3 逆向文档与脚本（`docs/classstudy/`、`tools/classstudy/`）：
  - `unpack_dex.py` 从 SecNeo 壳 `classes.dex` 重建 dex1（6716 类）与 dex2（3165 类，业务类所在）
  - `fsp-sign.js` 复现 `S-Auth-*` HMAC 签名、authType=1 的 RSA+AES 加密与响应解密；
    `mock-api.js` 本地校验签名并模拟审核/权限/下载/MD5 接口
  - `patch_smali.py` / `manifest_patch.py` 去掉 SecNeo 入口并打 6 个补丁（审核恒通过、文件 MD5
    校验恒通过、后台 MD5 复查关闭、评论/分享恒允许），在本机打出并签名的实验 APK 未上平板实测
  - 已确认 35 个接口全为 HTTPS 严格 TLS；平板无法卸载/重装/装 CA，改包因签名不一致与 SecNeo
    完整性校验无法部署，现有劫持配置（spark/ai/wjx/cycore、`bj.download.cycore.cn`）保持不变

### 修复
- 阅读器跳转在切网后失效：点击时先探测是否仍在热点内——在则走跳转子域全屏 iframe，
  已切网则全屏 iframe 直接内嵌原始地址，并把 nip.io 域名就地换成字面 IP（不再依赖公网 DNS）。
  原先切网后跳转子域被公网 DNS 解析到真实服务器返回 403，整页直接跳转在 WebView 里
  报「网络异常」；iframe 直嵌要求目标站允许被嵌（ClassIntra 服务端已关闭 X-Frame-Options）
- 跳转后头像/图片/视频不显示：跨站 iframe 里 `<img>`/`<video>` 请求不带 `SameSite=Lax`
  登录 cookie（XHR 有 Authorization 头不受影响），依赖 cookie 的云盘文件接口全部 401。
  ClassIntra 客户端改为资源加载失败时自动补 `?token=` 重试（服务端 `extractToken`
  原生支持查询参数），见 `client/src/utils/media-auth.js`
- 改为单一常驻看门狗，避免恢复任务重复启动多个实例
- 增加启动冷却和项目进程精确匹配，避免进程风暴
- 移除隐藏任务中对 `timeout /t` 的依赖
- 启动热点失败时不再继续启动代理
- 保留 `SharedAccess` 的恢复逻辑，降低热点异常风险
