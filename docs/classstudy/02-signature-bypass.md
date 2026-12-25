# 02 · 签名 / 加密 / 接口校验（路线 2）

## 1. 固定配置（来自 `res/values/strings.xml`）

| 项 | 值 |
|---|---|
| API Host | `xktptapi.changyan.com`（443，全部接口 `SCHEME_HTTPS`） |
| AppId | `YFil5acT` |
| AppSecret | `9mzUQjwEUeuUs6mVz6aegJRZHiFEDASs` |
| Stage | `RELEASE` |
| SDK 版本（`BuildConfig.VERSION_NAME`） | `1.0.7` |
| SDK User-Agent | `ShieldAndroidSDK` |
| RSA 公钥（X.509 SubjectPublicKeyInfo，HEX） | `305C300D06092A864886F70D0101010500034B0030480241008C7DD2EC94FDD809616F9A6CF6690C1C1A02AA1FFC5FD2AA71B2945F65A2C442EDE3B62F997C1B2EBE2ECDF57B52EC369A5934D4951EDC70FEA11E977DABA3810203010001` |

`AppModule.provideOkHttpClient` 只配置了超时、日志与 token 拦截器，没有任何 TrustAll /
自定义 `sslSocketFactory` / `hostnameVerifier`，走系统默认严格 TLS。未装 CA 的设备无法
本地 MITM 这些 HTTPS 接口。

## 2. 请求头与签名算法

复现文件：`com.iflytek.fsp.shield.android.sdk.util` 下的 `RequestUtil`、`SignUtil`、
`CryptoUtils`、`Native2AsciiUtils`，以及 `com.iflytek.classstudy.data.http.ApiHelperImpl`。

### 2.1 请求组装顺序

`ApiHelperImpl.handleRequest`：

1. 写入业务头（存在时）：`S-Auth-DeviceId`、`S-Auth-ClientType=android`、`S-Auth-Token`；
2. 设置 host `xktptapi.changyan.com`、port `443`；
3. 若 `authType == 1`，先执行 `RequestUtil.cryptRequest`（见 2.3），再执行 `buildSdkRequest`。

`RequestUtil.buildSdkRequest`：

1. 用 path 参数替换路径中的 `[name]`；
2. 依次设置：
   - `S-Auth-Nonce` = 随机 UUID
   - `S-Auth-Version` = `1`
   - `S-Auth-Timestamp` = 毫秒时间戳
   - `S-Auth-GroupId` = 该接口的 groupId
   - `User-Agent` = `ShieldAndroidSDK`
   - `S-SDK-Version` = `1.0.7`
   - 当 form 参数为空且 body 非空时：`S-Content-MD5` = `Base64(MD5(body))`
   - `S-Auth-Stage` = `RELEASE`
   - `S-Auth-AppId` = `YFil5acT`
3. 计算 `S-Auth-Signature`。

### 2.2 签名（`SignUtil.sign`）

签名路径串 `pathWithQuery`：

- 取 `path`，把 query map 用 `buildParamString` 编码后拼成 `path?query`；
- 编码规则：每个值做 Java `URLEncoder.encode(value, "UTF-8")`，再把 `+` 统一替换为 `%20`；
  键不做编码；`k=v` 之间用 `&` 连接；
- 注意 Java `ApiRequest.querys` 是 `HashMap`，遍历顺序是哈希桶顺序而非插入顺序。
  `fsp-sign.js` 按命令行传入顺序拼接；对着实网或严格回放时，应以抓到的实际 URL 参数顺序为准
  （mock 校验 `req.url`，顺序自洽即可）。

待签串（`buildStringToSign`）按顺序放入 6 项，**过滤空值**后用 `|` 连接：

```
[pathWithQuery, S-Auth-RandomKey, S-Auth-Nonce, S-Auth-Timestamp, S-Auth-AppId, S-Content-MD5]
```

签名结果：

```
S-Auth-Signature = Base64( HMAC-SHA256( key = AppSecret, data = 待签串UTF8 ) )
```

最后 `parseToOkRequest` 对所有 header 值执行 `Native2AsciiUtils.native2Ascii`：仅把码点
`> 0xFF` 的字符转成 `\uXXXX`，ASCII/Latin-1 原样保留。

### 2.3 `authType = 1` 加密（仅 `getCacheUrl`）

`RequestUtil.cryptRequest`：

1. `randomKey = (int)((Math.random() * 9 + 1) * 100000)`，得到 100000–999999 的十进制字符串；
2. `S-Auth-RandomKey = Base64( RSA/ECB/PKCS1Padding(公钥, randomKey) )`；
3. AES key = `MD5(randomKey)` 的 32 位十六进制字符串取 `[8, 24]` 并转小写（16 字节 ASCII）；
   IV = 16 字节全 0；算法 `AES/CBC/PKCS5Padding`；
4. 若 form 非空：把 `buildParamString(form)` 编码成 UTF-8、AES 加密、Base64 后作为 body 字节，
   并清空 formParams；若有 body 则直接 AES 加密；若有多部分表单也先序列化再加密；
5. 之后进入 `buildSdkRequest`：由于 formParams 已清空，加密后的 body 会计算 `S-Content-MD5`，
   并参与签名；存在 body 时 Content-Type 取 `application/octet-stream; charset=UTF-8`。

响应解密：`ApiHelperImpl.handleResponse` 确实实现了「响应头带 `S-Auth-RandomKey` 时，
用公钥做 RSA 解密得到 randomKey，再用 AES 解密响应体」。但 `execute()` 里**只在非 HTTPS
分支调用 `handleResponse`**；6.0.1.3 全部接口是 HTTPS，所以 authType=1 的响应实际由
`ResponseHandler.parseResponse` 直接按明文 JSON 解析。实测线上 `getCacheUrl` 也返回明文 JSON。

## 3. `fsp-sign.js`

用于本地复现签名与请求，不发请求时只打印组装结果：

```bash
node tools/classstudy/fsp-sign.js GET /futureclass/studentserver/stuRes/v2/school/getDownloadUrl \
  --group 51a521bd781245e49f2d9eacd42c29e8 \
  --query userId=stu1 --query resId=demo --query platform=changyan
```

发请求：

```bash
# 指向本地 mock
node tools/classstudy/fsp-sign.js GET /futureclass/resourceServer/share/resource/review/result \
  --group 80f129f1288e40efab6a9343198bcd9d --query resId=mock-res-0001 \
  --host 127.0.0.1 --port 18443 --scheme http --send

# 线上探测（需要有效登录 token 的接口会返回业务 403，但签名/APPID 校验已通过）
node tools/classstudy/fsp-sign.js GET /futureclass/resourceServer/token/ban/stu/permit/status \
  --group abc3147bc59f4399945ab95bc4c7dc46 --query studentId=demo --send
```

参数：`--auth 1` 开启加密；`--form k=v` 表单；`--body s` 原始 body；`--token t` 写
`S-Auth-Token`；`--device d` 写 `S-Auth-DeviceId`；`--header k=v` 附加头；`--json` 预留。

模块导出：`buildSignedRequest`、`signRequestHeaders`、`javaUrlEncode`、`native2Ascii`、
`aesEncode/aesDecode`、`rsaEncode/rsaPubDecode`、`decodeResponse`、`DEFAULT_CONFIG`。

### 线上验证记录

| 请求 | 结果 | 结论 |
|---|---|---|
| `GET .../permit/status?studentId=demo`（不带 token） | HTTP 403 `{"message":"[S-AUTH-TOKEN]校验失败!","statusCode":"SHD-0103"}` | APPID、基础头、HMAC 签名已通过，才会走到 token 校验 |
| `POST /futureclass/cacheServer/getCacheUrl`（`--auth 1`） | HTTP 200 `{"code":200,"message":"SUCCESS","data":{"cacheDownloadUrl":"","downloadUrl":"","cachePreviewUrl":"","previewUrl":""}}` | RSA 随机密钥头、签名与请求格式被服务端接受 |

注意：线上 `permit/status` 等接口要求真实登录态（`S-Auth-Token` / `S-Auth-DeviceId`），
`fsp-sign.js` 不会伪造登录；它的用途是协议复现、mock 联调与验证签名实现。

## 4. 本地 mock（`mock-api.js`）

```bash
node tools/classstudy/mock-api.js --port 18443
# 可选：--bind 127.0.0.1 --resource <真实文件> --tls
```

已实现的关键接口：

| 路径 | 响应 |
|---|---|
| `/futureclass/resourceServer/share/resource/review/result` | `resultStatus=2, riskLevel="PASS"` → 本地判定为 0（通过） |
| `/futureclass/resourceServer/share/resource/review/batch/result` | 按 form `resIds` 返回每条 PASS |
| `/futureclass/resourceServer/token/ban/stu/permit/status` | `ifPermitComments=true, ifPermitShare=true` |
| `/futureclass/studentserver/stuRes/v2/school/getDownloadUrl` | `{fileUrl: "<mock>/files/resource"}` |
| `/futureclass/studentserver/stuRes/v2/school/getPreviewUrl` | 各预览 URL 指向 mock 文件 |
| `/futureclass/cacheCenter/projectResource/getResourceFile` | 返回 mock `fileInfos`（fileType 0/2/3） |
| `/futureclass/cacheCenter/areaProject/getUserProjects` | 返回一个 mock 项目 |
| `/futureclass/cacheServer/getCacheUrl` | 返回空缓存（与线上实测一致） |
| `/futureclass/studentserver/stuRes/school/md5` | 返回 mock 文件 MD5 |
| `/files/resource` | 支持 GET/HEAD/Range，返回资源字节 |

服务端会按第 2 节算法校验 `S-Auth-AppId`、`S-Auth-Version/Nonce/Timestamp` 和
`S-Auth-Signature`，并输出 `[API] ... OK/FAIL` 日志。authType=1 的请求体由 App 公钥加密，
mock 没有对应私钥，因此只校验签名与 query，不尝试解密 body（`getCacheUrl` 本身没有 body）。

联调实测（`fsp-sign.js` → `mock-api.js`）：

- `getDownloadUrl` → 200，`data.fileUrl=http://127.0.0.1:18443/files/resource`
- `review/result` → 200，`resultStatus=2, riskLevel=PASS`
- `md5` → 200，返回 `28ff43d8b126141c81f4bf0c76f5e9e8`

## 5. 接口校验的本地绕过（smali）

真正的接口校验发生在 App 本地与下载流程里，不依赖服务端必须返回特定字段：

- `VerifyResultUtil.getStatus` 决定审核状态（0/1/2），`ResourceDetailPresenter` 只在状态为 1
  时拦截下载；补丁使其恒返回 0。
- 下载后的目录文件 MD5 校验（`checkFile` / `checkFileMd5`）与后台复查
  （`FileCheckService.handleResourceMd5`）由 [`patch_smali.py`](../../tools/classstudy/patch_smali.py)
  绕过，详见 `03-features-permissions.md`。

再次强调：上述 smali 补丁只能作用于重打包 APK（路线 1），在目标平板上因签名不一致 + SecNeo
完整性校验而无法安装；`fsp-sign.js` / `mock-api.js` 也替代不了平板的严格 TLS 校验。
