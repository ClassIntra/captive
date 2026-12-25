# Captive

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D18.0.0-brightgreen.svg)](https://nodejs.org/)
[![Windows](https://img.shields.io/badge/Platform-Windows_10%2F11-0078d4.svg)](https://www.microsoft.com/)

> 校园热点 Captive Portal — 拦截 DNS 将学生设备透明重定向到 ClassIntra，支持开机自启与自动恢复

[ClassIntra](https://github.com/ClassIntra/ClassIntra) | [文档](https://classintra.github.io) | [QQ 群](http://qm.qq.com/cgi-bin/qm/qr?_wv=1027&k=y_6ndZUGpNu6dTuvpI4U3NQDs5FtIzIx&authKey=Tb2h7C6Ppe2r2WPKpvqLw1xnzjET5sfWBE45XjSvKOSJagX2WkkTx1Pat2EbqshZ&noverify=0&group_code=1074276021)

## 简介

Captive 是 [ClassIntra](https://github.com/ClassIntra/ClassIntra) 的配套工具，适用于校园热点场景。当学生设备连接到超脑的移动热点后，无需任何客户端配置，即可在 DNS 层自动将指定教育平台域名重定向到 ClassIntra 服务。

**典型使用场景：** 教师在课堂上开启电脑热点，学生平板连接后，访问学科网、畅言智慧课堂等平台时自动跳转到 ClassIntra 内网平台。

## 工作原理

```
学生设备（平板/手机）
  │
  ├─ DNS 查询："spark.changyan.com 的 IP 是什么？"
  │  └─ Captive 拦截 → 返回 192.168.137.1（教师电脑热点 IP）
  │
  └─ HTTPS 请求发往 192.168.137.1:443
     └─ Captive 终止 TLS → 转发明文 HTTP 到 localhost:9110（ClassIntra）
```

教师电脑上运行两个服务：

- **DNS 服务器**（UDP 53）— 拦截配置的域名，返回热点 IP（`192.168.137.1`），其他查询正常转发到上游 DNS
- **HTTPS 反向代理**（TCP 443）— 使用自签名证书终止 TLS，将请求透明转发到本地 ClassIntra 后端

## 功能特性

- DNS 层域名拦截 — 学生设备零配置
- HTTPS 反向代理 + TLS 终止
- WebSocket 代理支持
- 全屏 iframe 隐形跳转 — `t<端口>-<主机>` 跳转子域按 SNI 反代回原站，http 目标在 https 页面里也不受混合内容拦截
- 开机自动启动（Windows 计划任务）
- 看门狗自动崩溃恢复
- 热点状态监控（断线自动重启）
- 静默后台运行（无弹窗）
- 卸载时完整清理

## 环境要求

- **系统：** Windows 10 / 11
- **运行时：** [Node.js](https://nodejs.org/) >= 18.0.0
- **权限：** 管理员（绑定 53 和 443 端口需要）
- **后端：** ClassIntra 或其他本地服务运行在 `localhost:9110`

## 快速开始

### 1. 安装依赖

```bash
git clone https://github.com/ClassIntra/captive.git
cd captive
npm install
```

### 2. 生成 TLS 证书

```bash
# 方式一：PowerShell（管理员）
New-SelfSignedCertificate -DnsName "spark.changyan.com","ai.changyan.com","www.wjx.cn" -CertStoreLocation "Cert:\LocalMachine\My" -NotAfter (Get-Date).AddYears(5)

# 方式二：OpenSSL
openssl req -x509 -newkey rsa:2048 -keyout certs/key.pem -out certs/cert.pem -days 1825 -nodes -subj "/CN=spark.changyan.com"
```

### 3. 启动

```bash
# 交互模式（可见控制台窗口）
start-hotspot-redirect.bat

# 或直接用 Node.js（需要管理员权限）
node hotspot-redirect.js
```

### 4. 连接测试

1. 开启电脑移动热点（或让脚本自动开启）
2. 学生设备连接热点
3. 浏览器访问 `https://spark.changyan.com`
4. 接受自签名证书警告
5. 请求被转发到本地 ClassIntra（端口 9110）

## 开机自启动（推荐）

```bash
# 右键 → 以管理员身份运行
install-auto-start.bat
```

会创建两个 Windows 计划任务：

- **IR_Hotspot_Redirect** — 开机 30 秒后触发，静默模式运行
主任务本身配置了无限运行时间和任务级失败恢复，不再创建第二个周期恢复任务，避免多个看门狗同时运行。

### 卸载自启动

```bash
# 右键 → 以管理员身份运行
uninstall-auto-start.bat
```

## 配置说明

编辑 `hotspot-redirect.js` 中的 `CONFIG` 对象：

```javascript
const CONFIG = {
  interceptDomains: ['spark.changyan.com', 'ai.changyan.com', 'www.wjx.cn'],
  hotspotIP: '192.168.137.1',   // Windows 热点默认 IP
  dnsPort: 53,
  httpsPort: 443,
  upstreamDNS: '223.5.5.5',     // 阿里 DNS
  targetHost: 'localhost',
  targetPort: 9110,             // ClassIntra 后端端口
  certDir: path.join(__dirname, 'certs'),
};
```

可选字段：

- `readerHosts` — 命中这些 Host 时忽略原路径，统一改写成 `/` 转发到阅读器（例如把班级资料下载域名 `bj.download.cycore.cn` 导向阅读器首页）
- `downloadHosts` — 命中时只记录完整 URL 并返回 404，用于排查下载地址（命中时优先于 `readerHosts`）
- `passthroughHosts` — 443 端口按 SNI 透传（不终止 TLS）的域名，默认 `bj.download.cycore.cn`、`download.cycore.cn`；装不了 CA 的设备靠它让 HTTPS 资源直连真实 CDN
- `logForwardedQueries` — 设为 `true` 时把未拦截的 DNS 查询也写入日志，用于定位设备访问的域名；排查完应关掉，否则日志增长很快

### 添加拦截域名

在 `interceptDomains` 数组中添加，子域名自动匹配：

```javascript
interceptDomains: [
  'spark.changyan.com',    // 畅言智慧课堂
  'ai.changyan.com',       // 畅言 AI
  'www.wjx.cn',            // 问卷星
  'example.com',           // 自定义域名（同时匹配 *.example.com）
],
```

## 跳转子域（全屏 iframe 反代）

阅读器页面经 https 提供，而跳转目标通常是 http；https 页面里直接嵌 http iframe 会被浏览器
当混合内容拦掉，目标站的 `X-Frame-Options: SAMEORIGIN` 也会拒绝被嵌。为此 Captive 提供一个
按 SNI 路由的跳转子域：

```
阅读器里点击隐藏入口
  └─ 页面把 http://192-168-40-73.nip.io:9001/business/ 改写成
     https://t9001-192-168-40-73--nip--io.spark.changyan.com/business/
     └─ Captive 按 SNI 解析：t<端口>-<主机（点换成两个减号）>.spark.changyan.com
        └─ 反代到 http://<主机>:<端口>，并剥掉 X-Frame-Options / CSP frame-ancestors
```

- `*.spark.changyan.com` 的 DNS 拦截规则与证书通配符 SAN（`*.spark.changyan.com`）天然覆盖该子域，无需额外配置
- `*.nip.io` 的 IP 型域名在代理内本地换算，断外网也能跳
- 跳转 HTML 里注入的 `window.__WS_PORT__` 会被改写成 `443`，WebSocket 升级同样经 443 反代到原站：
  先试原端口，被拒再回退 `+1000` 附属端口（ClassIntra：9001 → 10001）
- 主机名含 `--`（punycode 等）时阅读器侧拒绝编码，退回直接跳转
- 跳转分两种状态，点击时先探测是否还在热点内（现拉一次阅读器首页，正文带 `jumpFrameUrl`
  标记即在）：在热点内走上文的跳转子域；已切网则全屏 iframe 直接内嵌原始地址，且 `nip.io`
  型域名就地换成字面 IP、不依赖任何 DNS。切网后跳转子域会被公网 DNS 解析到真实服务器
  返回 403，而整页直接跳转在 WebView 里会报「网络异常」，iframe 子框架加载不受此限——
  前提是目标站允许被嵌：ClassIntra 已在服务端关闭 `X-Frame-Options`，且该 WebView 放行
  混合内容（http iframe 可加载）
- 跨站 iframe 媒体凭据：目标站嵌入阅读器 iframe 后相对其就是「跨站」，`SameSite=Lax`
  的登录 cookie 在跨站 iframe 的 `<img>`/`<video>` 请求里不会携带，云盘文件/头像会
  全部 401（XHR 有 `Authorization` 头不受影响，表现为「页面正常、图片视频全挂」）。
  ClassIntra 端已兜底：资源加载失败时自动补 `?token=`（服务端 `extractToken` 原生
  支持查询参数）重试一次，见 `client/src/utils/media-auth.js`；自建目标站需注意同样的坑
- 编码/解码逻辑分别在 `index.html` 的 `jumpFrameUrl()` 与本文件的 `parseJumpServername()`，改动需两边同步

## 项目结构

```
captive/
├── hotspot-redirect.js          # 核心：DNS 服务器 + HTTPS 反向代理
├── web-server.js                # 9110 静态阅读器页面服务（PM2 captive-web 托管）
├── start-web-server.bat         # 手动启动 9110 的兜底脚本
├── watchdog.ps1                 # 健康监控（每 15 秒检查）
├── watchdog-loop.bat            # 外层包装：看门狗崩溃时自动重启
├── start-hotspot-redirect.bat   # 主启动脚本（交互 & 静默）
├── stop-hotspot-redirect.bat    # 优雅停止
├── start-hotspot.ps1            # WinRT API 启动移动热点
├── install-auto-start.bat       # 安装开机自启动
├── uninstall-auto-start.bat     # 卸载自启动
├── configure-task-recovery.ps1  # 配置任务无限制运行时间
├── launch-silent.vbs            # 计划任务静默启动器
├── debug-start.bat              # 调试用简化启动
├── certs/                       # TLS 证书（已 gitignore）
├── logs/                        # 运行日志（已 gitignore）
├── docs/classstudy/             # 班级资料 App 6.0.1.3 逆向/协议/补丁文档
├── tools/classstudy/            # 去壳、签名复现、mock 服务端、smali 补丁脚本
└── package.json
```

## 常见问题

### 端口 53 被占用

Windows 可能有 DNS 服务（SharedAccess/ICS）绑定到 53 端口：

1. **必须以管理员身份运行** — 绑定 53 和 443 端口需要管理员权限
2. **检查占用者：**

```powershell
Get-NetUDPEndpoint -LocalPort 53 | Select-Object OwningProcess, @{N='Process';E={(Get-Process $_.OwningProcess).ProcessName}}
```

### 热点频繁断开

看门狗会监控热点状态并在断线时自动重启。检查热点服务：

```powershell
Get-Service -Name SharedAccess
```

### 客户端证书警告

预期行为。代理使用自签名证书，客户端必须接受警告才能继续。

### 后端不可用（502）

ClassIntra 或其他后端服务必须在 `localhost:9110` 上运行。请先启动 ClassIntra 再启动 Captive。

### 80 端口文件分发

`hotspot-redirect.js` 同时在 TCP 80 上提供静态下载服务，只接受回环地址与热点子网（`192.168.137.0/24`）的请求：

- `GET /` 或 `GET /_list` — 列出 `downloads/` 目录里的文件（`GET /?json=1` 返回文件名 JSON 数组）
- `GET /d/<文件名>` — 以附件（`Content-Disposition: attachment`）形式返回文件

该服务不是透明代理：热点内设备直接访问其他 HTTP 站点时也会落到本机 80 端口。因此「把下载域名劫持到阅读器」只对能手动接受证书警告的浏览器/WebView 生效，App 内严格 TLS 的下载仍会失败（证书不受信任）。

### 80 端口资源替换（图片 / 视频）

班级资料 App（`com.iflytek.classstudy`）的 API 与下载链路都是严格 TLS，但**它加载的图片/视频走的是明文 HTTP**
（实测 Host `bj.download.cycore.cn`，路径 `/zhkt/…`、`/question/…`，UA 为 `Dalvik/2.1.0 … CB-C8hPro-STU`
和 `okhttp/5.1.0`）。这类请求会落到本机 80 端口，是唯一能改内容的地方，因此 80 服务内置了替换：

- 判定：Host 为 `bj.download.cycore.cn` / `download.cycore.cn`，且路径以 `/zhkt` 或 `/question` 开头（含 `/zhkt-mdm-service`、`/zhkt-beike`、`/zhkt-student`）；其他路径只要扩展名是图片/视频/音频（如 `/zx-container-client/…jpg`）也按资源处理
- 取值：优先 `downloads/_replace.<扩展名>`，其次 `downloads/` 里同名扩展名文件，最后按扩展名族回退（图片族、视频族、音频族；`.flv` 已归入视频族，可回退到 `_replace.mp4`）
- 响应：按文件真实类型给 `Content-Type`，支持 `Range`（播放器和部分图库会带），日志打 `[RES] RES-hit …`
- 443 端口按 SNI 分流：`bj.download.cycore.cn` / `download.cycore.cn` **不做 TLS 终止**，ClientHello 里的 SNI 命中就原样透传到真实 CDN（用上游 DNS `223.5.5.5` 解析，`[PASS] … -> ip:443`）；其余域名仍走本地证书终止（阅读器 / 跳转子域）
- 透传的原因：现场平板装不了 CA，严格 TLS 的下载一旦被本地证书拦截就是 `certificate unknown`，资源下载直接失败并弹「资源预览失败」；透传后 HTTPS 资源能正常从真实服务器加载，同时 DNS 仍把域名指向本机，80 端口明文资源替换继续生效
- 首次启动若 `downloads/_replace.png` 不存在，会自动生成一张占位图（内置 PNG 编码，无第三方依赖）

替换 `downloads/_replace.png` 和 `downloads/_replace.mp4` 即可换成自己的引导图/视频。第一次改造前建议先留一张
能一眼认出的测试图（例如带「本资源由校园网返回」字样），用来确认平板上的 App 确实渲染了我们回的内容。

限制（务必看清）：

- 只改「显示出来的内容」，改不了 App 逻辑，也绕不过签名、`DOWNLOAD_RECORD` 库记录与文件 MD5 校验
- 只对走明文 HTTP 的资源有效；走 https 的资源由 SNI 透传直连真实 CDN，能正常加载但**内容不可替换**（未装 CA 的设备上无法解密）
- 路径前缀、`_replace` 命名都是本项目的约定，App 换版本后需要重新核对请求日志

## 班级资料 App 逆向与协议文档

对班级资料 App（`com.iflytek.classstudy` v6.0.1.3）的静态去壳、fsp shield 签名复现、
本地校验补丁与 35 个接口清单整理在 [`docs/classstudy/`](docs/classstudy/README.md)，可复现脚本在
[`tools/classstudy/`](tools/classstudy)：

- 去壳/改包：`unpack_dex.py`、`patch_smali.py`、`manifest_patch.py`
- 签名/加密与本地 mock：`fsp-sign.js`、`mock-api.js`
- 结论：API 与文件下载均为严格 TLS；平板无 root/ADB 且装不了 CA，重签名 APK 也无法覆盖安装，
  改包产物仅作静态分析/测试环境用途。现有 `interceptDomains` / `readerHosts` / `passthroughHosts`
  劫持配置未做取消或收窄，现场仍依赖 80 端口明文图片/视频替换与 443 SNI 透传。

## 相关项目

- [ClassIntra](https://github.com/ClassIntra/ClassIntra) — 校园内网 WebOS 平台
- [ClassIntra 文档](https://classintra.github.io) — 完整使用与部署指南

## 许可证

[MIT](LICENSE)
