# 04 · 协议、下载链路与资源清单（路线 4）

数据来源：`com.iflytek.classstudy` v6.0.1.3 脱壳后的 dex2（`ApiHelperImpl`、`ResourceDetailPresenter`、
`DownloadService`、`FileCheckService`、`AndroidManifest.xml`、`strings.xml`、资源文件）与线上/本地 mock 验证。

## 1. 全局配置

| 项 | 值 |
|---|---|
| API Host / 端口 | `xktptapi.changyan.com:443`（所有 `ApiRequest` 都是 `SCHEME_HTTPS`） |
| AppId | `YFil5acT` |
| AppSecret | `9mzUQjwEUeuUs6mVz6aegJRZHiFEDASs` |
| publickey（HEX） | `305C300D06092A864886F70D0101010500034B0030480241008C7DD2EC94FDD809616F9A6CF6690C1C1A02AA1FFC5FD2AA71B2945F65A2C442EDE3B62F997C1B2EBE2ECDF57B52EC369A5934D4951EDC70FEA11E977DABA3810203010001` |
| stage | `RELEASE` |
| SDK 版本 / UA | `1.0.7` / `ShieldAndroidSDK` |

每个请求由 `ApiHelperImpl.handleRequest` 统一补充 `S-Auth-DeviceId`（可取时）、
`S-Auth-ClientType=android`、`S-Auth-Token`（登录后），再走 fsp shield 签名；签名与 authType=1
加密细节见 [`02-signature-bypass.md`](02-signature-bypass.md)。

## 2. 35 个接口清单

`*` 表示 `addParam(..., z=true)` 必填；未标的为可选（为空时不加入 map）。请求头一列只列接口
额外添加的业务头，`S-Auth-*` 通用头由 SDK 统一添加。

| # | 方法/路径 | auth | groupId | 参数（query/form/header） |
|---|---|---|---|---|
| 1 | GET `/futureclass/resourceServer/resource/addCollect` | 0 | `51a521bd781245e49f2d9eacd42c29e8` | query: `userId*`, `resourceId*`, `foldResourceId`, `resType*`, `extension*`, `subjectCode`, `sourceType` |
| 2 | GET `/futureclass/resourceServer/directory/dir/add` | 0 | `504131b3c59a4f49be50306165ee0a47` | query: `userId*`, `EDU_LOG_UPLOAD_SOURCE_NAME`, `subjectCode*`, `parentId` |
| 3 | POST `/futureclass/resourceServer/heartFeedback/add` | 0 | `abc3147bc59f4399945ab95bc4c7dc46` | query: `content*`, `shareTaskId*`, `userId*`, `userName*`, `userRole*`, `resourceId*`, `parentId`, `folderResourceId` |
| 4 | GET `/futureclass/resourceServer/resource/addResPoint/token` | 0 | `51a521bd781245e49f2d9eacd42c29e8` | query: `userId*`, `resId*`；header: `S-Auth-DeviceId`, `S-Auth-ClientType`, `S-Auth-Token` |
| 5 | GET `/futureclass/resourceServer/resource/cancelCollect` | 0 | `51a521bd781245e49f2d9eacd42c29e8` | query: `userId*`, `resourceId*`, `foldResourceId` |
| 6 | GET `/futureclass/resourceServer/resource/cancelResPoint` | 0 | `51a521bd781245e49f2d9eacd42c29e8` | query: `userId*`, `resId*` |
| 7 | GET `/futureclass/resourceServer/directory/dir/delete` | 0 | `504131b3c59a4f49be50306165ee0a47` | query: `dirId*` |
| 8 | GET `/futurecalss/resourceServer/heartFeedback/delete`（原包拼写如此） | 0 | `abc3147bc59f4399945ab95bc4c7dc46` | query: `id*` |
| 9 | GET `/futureclass/studentserver/studentTask/listFolderLearnByState` | 0 | `f93f1aca22d347039fce412efea90c8d` | query: `userId*`, `parentFolderId*`, `pageNum`, `limit=15`, `thumbSize=0_0`；header: `S-Auth-DeviceId`, `S-Auth-ClientType`, `S-Auth-Token` |
| 10 | POST `/futureclass/cacheServer/getCacheUrl` | **1** | `3214192af32046edadf514fe5514b915` | query: `userId*`, `downloadUrl*`, `previewUrl*`（无 body/form） |
| 11 | POST `/futureclass/studentserver/studentTask/v3/collectList` | 0 | `f93f1aca22d347039fce412efea90c8d` | query: `userId*`, `subjectCode*`, `pageNum`, `limit=15`, `thumbSize=0_0` |
| 12 | POST `/futureclass/resourceServer/studentTask/collectSubjectList` | 0 | `f93f1aca22d347039fce412efea90c8d` | query: `userId*` |
| 13 | GET `/futureclass/studentserver/stuRes/v2/school/getDownloadUrl` | 0 | `51a521bd781245e49f2d9eacd42c29e8` | query: `userId*`, `resId*`, `platform` |
| 14 | GET `/futureclass/resourceServer/directory/dir/list` | 0 | `504131b3c59a4f49be50306165ee0a47` | query: `dirId`, `userId`, `subjectCode*`, `page`, `limit=10` |
| 15 | GET `/futureclass/studentserver/stuRes/v2/school/getPreviewUrl`（`getH5`） | 0 | `80f129f1288e40efab6a9343198bcd9d` | query: `userId`, `resId`；header: `S-Auth-DeviceId`, `S-Auth-ClientType`, `S-Auth-Token` |
| 16 | GET `/futureclass/resourceServer/heartFeedback/stulist` | 0 | `abc3147bc59f4399945ab95bc4c7dc46` | query: `userId*`, `shareTaskId*`, `folderResourceId` |
| 17 | POST `/futureclass/resourceServer/studentTask/v3/collectSubjectList` | 0 | `f93f1aca22d347039fce412efea90c8d` | query: `userId*` |
| 18 | GET `/futureclass/resourceServer/token/ban/stu/permit/status` | 0 | `abc3147bc59f4399945ab95bc4c7dc46` | query: `studentId*` |
| 19 | GET `/futureclass/resourceServer/studentTask/learnTaskByResId` | 0 | `f93f1aca22d347039fce412efea90c8d` | query: `userId*`, `resourceId*` |
| 20 | GET `/futureclass/cacheCenter/projectResource/getResourceFile` | 0 | `504131b3c59a4f49be50306165ee0a47` | query: `projectCode*`, `resourceId*`；header: `S-Auth-ClientType`, `S-Auth-DeviceId`, `S-Auth-Mac`, `S-Auth-ClientIp`, `S-Auth-ExtInfo`（后三个业务头为空串） |
| 21 | GET `/futureclass/studentserver/studentTask/v3/taskListOrderByState` | 0 | `f93f1aca22d347039fce412efea90c8d` | query: `userId*`, `subjectCode`, `learnState`, `pageNum`, `limit=15`, `thumbSize=0_0`, `startTime`, `endTime`, `extension`；header: `S-Auth-DeviceId`, `S-Auth-ClientType`, `S-Auth-Token` |
| 22 | GET `/futureclass/studentserver/studentTask/v3/listLearnTaskInDirectory` | 0 | `f93f1aca22d347039fce412efea90c8d` | query: `userId*`, `subjectCode`, `directoryId`, `thumbSize=0_0`, `pageNum`, `limit=15` |
| 23 | GET `/futureclass/resourceServer/studentTask/v3/taskSubjectList` | 0 | `f93f1aca22d347039fce412efea90c8d` | query: `userId*` |
| 24 | GET `/futureclass/cacheCenter/areaProject/getUserProjects` | 0 | `504131b3c59a4f49be50306165ee0a47` | query: `userId*`；header: `S-Auth-ClientType`, `S-Auth-DeviceId`, `S-Auth-Mac`, `S-Auth-ClientIp`, `S-Auth-ExtInfo` |
| 25 | POST `/futureclass/studentserver/resource/report/save` | 0 | `f93f1aca22d347039fce412efea90c8d` | header: `S-Auth-ClientIp`（值为 mHost）；form: `ResourceReportInfo` 各字段（反射取字段，必填） |
| 26 | GET `/futureclass/resourceServer/directory/task/move` | 0 | `504131b3c59a4f49be50306165ee0a47` | query: `dirId*`, `taskId*` |
| 27 | POST `/futureclass/resourceServer/share/resource/review/batch/result` | 0 | `80f129f1288e40efab6a9343198bcd9d` | form: `resIds*`（逗号分隔） |
| 28 | GET `/futureclass/studentserver/stuRes/school/md5` | 0 | `80f129f1288e40efab6a9343198bcd9d` | query: `resId*`（逗号分隔） |
| 29 | GET `/futureclass/resourceServer/share/resource/review/result` | 0 | `80f129f1288e40efab6a9343198bcd9d` | query: `resId*` |
| 30 | GET `/futureclass/resourceServer/directory/name/update` | 0 | `504131b3c59a4f49be50306165ee0a47` | query: `dirId*`, `EDU_LOG_UPLOAD_SOURCE_NAME*` |
| 31 | GET `/futureclass/resourceServer/resource/getResNote` | 0 | `51a521bd781245e49f2d9eacd42c29e8` | query: `shareTaskId*` |
| 32 | GET `/futureclass/studentserver/studentTask/v3/learnTaskListByTitle` | 0 | `f93f1aca22d347039fce412efea90c8d` | query: `userId*`, `schoolId*`, `subjectCode`, `title`, `pageNum`, `limit=15`, `thumbSize=0_0`；header: `S-Auth-DeviceId`, `S-Auth-ClientType`, `S-Auth-Token` |
| 33 | GET `/futureclass/studentserver/studentTask/folderSelfFeedback` | 0 | `f93f1aca22d347039fce412efea90c8d` | query: `userId*`, `resourceId*`, `folderLearnTaskId*`, `feedbackType*` |
| 34 | POST `/futureclass/resourceServer/studentTask/selfFeedback` | 0 | `f93f1aca22d347039fce412efea90c8d` | query: `userId*`, `resourceId*`, `learnTaskId*`, `feedbackType*` |
| 35 | GET `/futureclass/resourceServer/studentTask/taskViewProcess` | 0 | `f93f1aca22d347039fce412efea90c8d` | query: `userId*`, `learnTaskId*`, `checkState*` |

注：`#3 addHeartFeedback`、`#11 collectList`、`#12/#17 collectSubjectList`、`#34 selfFeedback`
虽然方法是 POST，参数实际都放在 query 上，没有 form/body；`#27` 是唯一带 form 的接口之一，
form 使用 `application/x-www-form-urlencoded`；`#10` 是唯一 `authType=1` 的接口。

## 3. 下载 / 预览链路

```
ResourceDetailActivity 详情页
  ├─ 点击下载/预览
  │    └─ ResourceDetailPresenter.startDownload / startPreview
  │         └─ startDownloadService → queryVerifyResult(data, url, z)（GET review/result）
  │              └─ VerifyResultUtil.getStatus
  │                   0=通过 → startRealDownloadService(url, z, 0)  Record.verifyStatus="pass"
  │                   2=未知 → startRealDownloadService(url, z, 2)  Record.verifyStatus=null
  │                   1=拦截 → 提示「资料未通过安全审核，暂不支持下载/查看」
  └─ startRealDownloadService
       └─ Intent(this, DownloadService) + action com.iflytek.resource.download
          + extra download_record（Serializable DownloadRecord，含 downloadUrl/md5/verifyStatus 等）
          └─ DownloadService.download(record)
               ├─ 删除 .temp 临时文件
               ├─ OkHttpUtils.get().url(record.downloadUrl).execute(FileCallBack)   // 严格 TLS
               ├─ onResponse: temp.renameTo(target)
               ├─ 非 zip/type=5/scom/zkhb → handleSuccess
               └─ 压缩包 → 解压 + listFile 遍历写 DownloadFileMd5（getMD5LimitLength）
```

资源 URL 解析（`ResourceDetailPresenter.getAreaResource`）：

1. 先 `getUserProjects(userId)` 取项目，再 `getResourceFile(projectCode, resourceId)` 取 `fileInfos`；
2. 根据 `ResourceFile.FileInfosBean.fileType` 选下载/预览 `fileUrl`（并用 `PingNet.pingIp(fileUrl)`
   探测可达性）；
3. 失败或需要走缓存时回退：
   - `getCacheUrl(userId, downloadUrl, previewUrl)`（authType=1），若返回 `cacheDownloadUrl` 非空
     则直接 `startDownloadService`；
   - 否则 `getDownloadUrlNoNeedCheckCache` → `getDownloadUrl(userId, resId, platform)`（返回
     `DownloadData.fileUrl`），再进入上面的 `startDownloadService` → `queryVerifyResult` 流程。
4. `getPreviewUrl` / `getH5` 返回 `H5Model`（`pdf`、`preview`、`previewForH5`、`previewForMobile`、
   `screenShot`），交给 H5/播放页；`getPreviewUrl` 与 `getH5` 使用同一路径和 groupId。

本地校验：审核状态、目录 MD5、下载记录 MD5、后台 `FileCheckService` 复查的细节及补丁见
[`03-features-permissions.md`](03-features-permissions.md)。

## 4. 明文 HTTP 与现有 Captive 劫持

6.0.1.3 的 API 与文件下载均为严格 TLS（`AppModule` / `OkHttpUtils` 无 TrustAll），未装 CA 时
443 端口无法解密，只能透传。唯一走明文 HTTP 的是**图片/视频预览资源**：

- Host：`bj.download.cycore.cn`、`download.cycore.cn`
- 路径前缀：`/zhkt`（含 `/zhkt-mdm-service`、`/zhkt-beike`、`/zhkt-student`）、`/question`
- 类型：`.jpg`、`.png`、`.mp4` 等（含 `.flv` 归入视频族，可回退到 `_replace.mp4`）
- 现场 UA：`Dalvik/2.1.0 (Linux; U; Android 9; CB-C8hPro-STU Build/PPR1.180610.011)`、`okhttp/5.1.0`

`hotspot-redirect.js` 对应行为（本次未改动配置）：

- 80 端口 `plainResHook`：命中上述 Host + 路径时返回 `downloads/_replace.<ext>`（或同族回退），
  支持 `Range`，日志 `[RES] RES-hit`；
- 443 端口：`readerHosts` 中的 `bj.download.cycore.cn` 走 `passthroughHosts` 的 SNI 透传，直连真实
  CDN，避免未装 CA 时出现 `certificate unknown`；
- `interceptDomains` 仍保留 spark / ai / wjx / cycore；`readerHosts` 仍含 `bj.download.cycore.cn`。

## 5. 导出组件（Manifest）

| 组件 | 导出/入口 | 关键 extra / 说明 |
|---|---|---|
| `com.iflytek.classstudy.ui.resourcedetail.ResourceDetailActivity` | 未写 `android:exported`，带 intent-filter；targetSdk 28 / Android 9 下默认导出。action: `com.iflytek.classstudy.ResourceDetailActivity`、`com.iflytek.classstudy.detail` | extra：`resource_intent`（Serializable `Resource.Data`）或 `resourceId`；`stu_launcher_code`/`stu_launcher_data`（`ACTION_LAUNCHER_PUSH` 分支）；`singleTop`、横屏 |
| `com.iflytek.classstudy.service.DownloadService` | 未写 `android:exported`，带 intent-filter `com.iflytek.resource.download`，Android 9 下默认导出 | extra：`download_record`（Serializable `DownloadRecord`，含 `downloadUrl`/`localPath`/`md5`/`verifyStatus`/`extension`/`resourceType` 等）、`download_toast`（boolean，默认 true）；`startForegroundService` 启动 |
| `com.iflytek.classstudy.data.db.ClassStudyContentProvider` | `android:exported="true"`，authority `com.iflytek.classstudy.provider` | 可直接 query/insert/update/delete；无 read/write permission 限制声明 |
| `com.iflytek.ebg.kt.utils.activity.EmptyActivity` | `android:exported="true"`，action `com.iflytek.ebg.kt.utils.ACTION_EMPTY_ACTIVITY` | 透明占位 Activity |

借助导出组件直接调 `DownloadService`/`ContentProvider` 也需要设备上能执行 Intent（adb/shell 或
已装应用），与「平板不能安装/无 ADB」约束冲突，因此仅作为协议/组件结论记录。

## 6. WebView / H5 结论

- `HtmlActivity`（extra/参数 `html_url`）、`WlhbaActivity`、`SmartMicroVideoActivity` **未导出**；
  `html_url` 为空会直接 `finish()`；以 `http` 开头时会拼 `file://` + `DOWNLOAD_PATH`。
  其 `shouldInterceptRequest` 只对 `192.168.40.*` / `192.168.125.*` 做本地空响应，不能用来劫持。
- H5 预览 URL 由 `getPreviewUrl` 下发（HTTPS），未装 CA 时 443 无法解密改写；H5 内部若加载
  `bj.download.cycore.cn` 的明文图片/视频，仍会命中 80 端口替换。
- OAuth 的 `LoginWebViewClient` 虽实现 `SslErrorHandler.proceed()`，但只用于账号登录/认证页，
  且登录后接口仍带 token，不是资料下载入口。
- `spark.changyan.com` 与 6.0.1.3 无关：dex2 字符串池中无 `spark` 业务引用，现场日志里带
  `MQQBrowser/6.2 TBS` 的请求来自 X5 WebView 中打开的其他页面/客户端，不是本 App 的资料接口。
- dex2 中确有少量内部/测试用的明文 http 地址（如 `dcp.changyan.com`、`csmp.changyan.cn`、
  `test.open.changyan.com/sso`、`test-aiplat.changyan.com/mzface/`），但 release 实际使用的是
  `https://csmp.changyan.cn/` 等 HTTPS 地址，DNS/80 改写无法生效。

## 7. 资源文件清单（APK 内可提取）

| 路径 | 说明 |
|---|---|
| `assets/data0.json` / `data1.json` / `data2.json` | 业务配置/映射数据（2–3 KB） |
| `assets/emoji.xml` | 表情资源 |
| `assets/gt4-index.html` / `gt4-loading.gif` / `gt4.js` | 极验验证码 GT4 前端页面 |
| `assets/new5.txt`（524,252 B） | 混淆/词典文本资源 |
| `assets/cucc/host_cucc.properties` | CUCC 主机配置 |
| `assets/meta-data/manifest.mf` / `rsa.pub` / `rsa.sig` | SecNeo 完整性校验元数据 |
| `lib/arm64-v8a/libDexHelper.so` | SecNeo 壳加载与完整性校验（含 `__b_a_n_g_c_l_e__check1234567_`、`/proc/self/maps` 反调试） |
| `lib/arm64-v8a/libijkffmpeg.so` / `libijkplayer.so` / `libijksdl.so` | ijkplayer 视频播放（`SmartMicroVideo` 等） |
| `lib/arm64-v8a/libp7zip.so` | 压缩包解压（zip/scom/zkhb） |
| `lib/arm64-v8a/libsqlcipher.so` / `libmmkv.so` | 本地数据库/键值存储 |
| `lib/arm64-v8a/libgtcore.so` / `libCtaApiLib.so` / `libkcrash*.so` / `libpl_droidsonroids_gif.so` | 验证码/统计/崩溃/GIF 依赖 |

WebView 相关缓存、`resource_intent` 等非文件资源不在此表；`res/` 下为常规 Android 资源（1937 个文件）。

## 8. 复现工具

- 签名与请求：`node tools/classstudy/fsp-sign.js ...`（见 02）
- 本地模拟服务：`node tools/classstudy/mock-api.js [--port 18443] [--tls] [--resource file]`
- 去壳：`python tools/classstudy/unpack_dex.py <apk> --out-dir out`
- 补丁 / Manifest：`patch_smali.py`、`manifest_patch.py`
