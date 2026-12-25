# 班级资料 App（com.iflytek.classstudy 6.0.1.3）逆向与实验文档

本目录记录对 **班级资料 App** `com.iflytek.classstudy` v6.0.1.3.xkt 的静态逆向、去壳、
签名/校验分析、补丁方案与本地协议复现。所有结论来自对 APK 的静态分析，不依赖也没改动
现有的 Captive 劫持配置（`spark.changyan.com` / `ai.changyan.com` / `www.wjx.cn` /
`cycore` 等劫持与 `bj.download.cycore.cn` 透传全部保留）。

> 仅用于自有设备、已授权环境下的兼容性与安全研究。请遵守当地法律与学校设备管理规定。

## 现场约束（决定了交付形态）

1. **平板不能卸载、重装、自行安装 App**，也没有 root / ADB / MDM，不能安装系统 CA 或用户 CA。
2. App 6.0.1.3 的业务 API 与文件下载全部是 **严格 TLS**（OkHttp 默认 TrustManager，没有任何
   TrustAll / 自定义 `sslSocketFactory`），未装 CA 时本地 443 无法解密或冒充 `xktptapi.changyan.com`。
3. 唯一能在平板上生效的现有入口是明文 HTTP 的图片/视频资源（`bj.download.cycore.cn` 的
   `/zhkt*`、`/question` 路径），由 `hotspot-redirect.js` 80 端口的 `plainResHook` 替换；
   HTTPS 资源由 443 SNI 透传直连真实 CDN。
4. 因此 **改包产物无法部署到平板**：即使重新签名，也与平板已装版本签名不一致而无法覆盖安装；
   即使强行安装，SecNeo 壳的完整性校验也会拦截被修改的 dex。

## 四条路线与交付物

| 路线 | 内容 | 交付物 | 状态 |
|---|---|---|---|
| 1. 改包 / 去壳 | 从 SecNeo 壳 `classes.dex` 重建 dex1/dex2，反编译、改 smali、重打包 | [`tools/classstudy/unpack_dex.py`](../../tools/classstudy/unpack_dex.py)、[`patch_smali.py`](../../tools/classstudy/patch_smali.py)、[`manifest_patch.py`](../../tools/classstudy/manifest_patch.py)、[`01-unpack.md`](01-unpack.md) | 已产出可反编译的 dex 与本地重签名 APK（**仅静态产物，未上平板实测**） |
| 2. 签名 / MD5 / 接口校验 | 复现 fsp shield 的 `S-Auth-*` 签名与 authType=1 加密；分析本地审核/MD5 校验并给 smali 补丁 | [`tools/classstudy/fsp-sign.js`](../../tools/classstudy/fsp-sign.js)、[`mock-api.js`](../../tools/classstudy/mock-api.js)、[`02-signature-bypass.md`](02-signature-bypass.md) | 已在线验证签名通过（能拿到业务 403 而非签名 403） |
| 3. 解锁类功能 / 权限 | 审核状态、下载校验、MD5 复查、评论/分享权限 | [`patch_smali.py`](../../tools/classstudy/patch_smali.py)、[`03-features-permissions.md`](03-features-permissions.md) | 补丁已打入重打包 APK；未实机验证 |
| 4. 协议 / 资源提取 | 35 个 `ApiRequest` 清单、参数、签名、下载/预览流程、WebView/导出组件结论 | [`04-protocol-resources.md`](04-protocol-resources.md)、[`mock-api.js`](../../tools/classstudy/mock-api.js) | 已完成静态梳理与本地 mock 联调 |

## 关键结论速览

- **壳**：APK 只有一个 `classes.dex`，实际是 SecNeo 的「桩 dex + dexdata0 容器」。
  `0x43dc` 起为内嵌 dex1（payload 头部跳过 `0x1000` 字节填充）；dex1 的 `0x82a000` 起又嵌
  dex2。重建后 dex1 有 6716 个类，dex2 独立后有 3165 个类，业务类位于 dex2。
- **签名**：所有 35 个业务接口都是 HTTPS + fsp shield 签名。固定配置：
  host `xktptapi.changyan.com`、appid `YFil5acT`、appSecret `9mzUQjwEUeuUs6mVz6aegJRZHiFEDASs`、
  stage `RELEASE`、SDK 版本 `1.0.7`。签名串为非空项用 `|` 拼接
  `[path?query, S-Auth-RandomKey, S-Auth-Nonce, S-Auth-Timestamp, appId, S-Content-MD5]`，
  HMAC-SHA256 后 Base64。仅 `getCacheUrl` 为 `authType=1`（RSA 包裹随机 AES key + AES-CBC 加密）。
- **校验**：本地审核状态由 `VerifyResultUtil.getStatus` 决定；下载前后有目录文件 MD5 校验与
  `DownloadRecord` / `DownloadFileMd5` 记录比对；`FileCheckService` 会延迟复查 MD5。
  `PermitStatusData` 只有 `ifPermitComments` / `ifPermitShare` 两个开关，**没有 VIP/付费/下载许可字段**。
- **可部署性**：改包 APK 只适合静态分析与有 root/模拟器的测试环境；在目标平板上无法安装。
  现有 `hotspot-redirect.js` 的劫持配置未做任何收窄或取消。

## 工具快速开始

```bash
# 1) 从原 APK 重建 dex1 / dex2（在输出目录得到 dex1_classstudy_dex.dex、dex2_standalone.dex）
python tools/classstudy/unpack_dex.py classstudy_6.0.1.3.xkt.apk --out-dir out

# 2) 生成一条带签名的请求预览（不加 --send 不发送）
node tools/classstudy/fsp-sign.js GET /futureclass/studentserver/stuRes/v2/school/getDownloadUrl \
  --group 51a521bd781245e49f2d9eacd42c29e8 \
  --query userId=stu1 --query resId=demo --query platform=changyan

# 3) 起本地 mock（默认 http://127.0.0.1:18443），再让 fsp-sign 指向它联调
node tools/classstudy/mock-api.js --port 18443
node tools/classstudy/fsp-sign.js GET /futureclass/resourceServer/share/resource/review/result \
  --group 80f129f1288e40efab6a9343198bcd9d --query resId=demo \
  --host 127.0.0.1 --port 18443 --scheme http --send

# 4) 对 apktool 工作区打 smali 补丁（默认业务 smali 在 smali_classes2）
python tools/classstudy/patch_smali.py <apktool_workspace> --smali-dir smali_classes2
python tools/classstudy/manifest_patch.py <apktool_workspace>
```

`mock-api.js --tls` 模式读取仓库根目录的 `certs/key.pem`、`certs/cert.pem`，仅建议在
PC/模拟器等可信任本地 CA 的环境使用；平板不可装 CA，不能靠它上线。

## 文档索引

- [`01-unpack.md`](01-unpack.md) — SecNeo 壳结构、dex 重建步骤、完整性校验与重打包说明
- [`02-signature-bypass.md`](02-signature-bypass.md) — fsp shield 签名/加密算法、mock 联调、接口校验绕过
- [`03-features-permissions.md`](03-features-permissions.md) — 审核/MD5/权限逻辑与 smali 补丁清单
- [`04-protocol-resources.md`](04-protocol-resources.md) — 35 个接口明细、下载/预览链路、导出组件与 WebView 结论
