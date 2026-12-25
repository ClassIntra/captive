# 03 · 功能 / 权限解锁与补丁清单（路线 3）

本路线处理 App 本地的审核、下载校验、MD5 复查与评论/分享开关。所有补丁由
[`tools/classstudy/patch_smali.py`](../../tools/classstudy/patch_smali.py) 对脱壳后的
`smali_classes2`（dex2）执行，可重复运行。

## 1. 实际存在的功能/权限点

静态分析确认，6.0.1.3 **没有 VIP、付费、会员、下载次数等字段**；与「权限」相关的主要是：

| 位置 | 逻辑 | 结论 |
|---|---|---|
| `VerifyResultUtil.getStatus(VerifyResultData)` | `resultStatus == 2 && riskLevel == "PASS"` → 0；`resultStatus == 2` 但非 PASS → 1；其他 → 2 | 0=审核通过（可下载/查看），1=拦截，2=未知/异常（允许进入下载流程） |
| `VerifyResultUtil.isBatchStatusPass` | 批量结果中不含状态 1 即返回 true | 批量审核判定 |
| `ResourceDetailPresenter.lambda$queryVerifyResult$40` | `getStatus==0` → `startRealDownloadService(str,z,0)`；`==2` → `startRealDownloadService(str,z,2)`；`==1` → 提示「资料未通过安全审核，暂不支持下载/查看」 | 本地拦截点 |
| `ResourceDetailActivity.startRealDownloadService` | `verifyStatus = (i == 0) ? "pass" : null`，写入 `DownloadRecord` 后启动 `DownloadService` | 只有 i=0 时记录为 pass |
| `ResourceDetailPresenter.checkFile(File,String)` | 遍历下载目录，对每个文件算 `FileUtil.getMD5LimitLength`，与 `DownloadFileMd5` 库记录比对（异常分支返回 false） | 本地文件完整性校验 |
| `ResourceDetailPresenter.checkFileMd5(Resource.Data)` → `lambda$checkFileMd5$47` | 对每个 `DownloadRecord`：扩展名为 zip 或资源类型为 5 时走目录/HTML 检查，否则重算文件 `getMD5LimitLength` 与记录比对；不匹配时删除 `DownloadRecord` 并删本地文件 | 启动/进入详情时的校验 |
| `DownloadService.handleDownloadRecordMd5` / `lambda$listFile$0` | 下载完成后算 MD5；压缩包（zip/scom/zkhb/type=5）解压后 `listFile` 遍历写入 `DownloadFileMd5` | 建立 MD5 记录 |
| `FileCheckService.handleResourceMd5` → `dealWithHtml` / `dealwITHNoHtml` | 延迟/随机取 `queryMd5ByStuSchoolResBatch` 服务端 MD5，与本地文件比对；不一致删除 `DownloadRecord` 和文件 | 后台复查 |
| `PermitStatusData` | 只有 `ifPermitComments`、`ifPermitShare` 两个 boolean；`ResourceDetailPresenter` 在 `isIfPermitComments()` 为 true 时才调用 `addHeartFeedback`，否则提示「老师已设置微课不能评论哦~」 | 评论/分享开关，不含付费权限 |

## 2. 补丁清单（`patch_smali.py`）

| # | 文件（`smali_classes2/com/iflytek/classstudy/`） | 方法 | 插入指令 | 效果 |
|---|---|---|---|---|
| 1 | `util/VerifyResultUtil.smali` | `getStatus(...)I` | 在 `.locals` 后插入 `const/4 v0, 0x0` + `return v0` | 审核状态恒为 0（通过） |
| 2 | `ui/resourcedetail/ResourceDetailPresenter.smali` | `checkFile(...)Z` | `const/4 v0, 0x1` + `return v0` | 目录文件 MD5 校验恒通过 |
| 3 | `ui/resourcedetail/ResourceDetailPresenter.smali` | `lambda$checkFileMd5$47$ResourceDetailPresenter(...)Ljava/lang/Boolean;` | `sget-object v0, Ljava/lang/Boolean;->TRUE:Ljava/lang/Boolean;` + `return-object v0` | 进入详情时不因 MD5 不符删除下载记录/文件 |
| 4 | `data/model/PermitStatusData.smali` | `isIfPermitComments()Z` | `const/4 v0, 0x1` + `return v0` | 恒允许评论 |
| 5 | `data/model/PermitStatusData.smali` | `isIfPermitShare()Z` | `const/4 v0, 0x1` + `return v0` | 恒允许分享 |
| 6 | `service/FileCheckService.smali` | `handleResourceMd5(...)V` | 插入 `return-void` | 关闭后台延迟 MD5 复查（`dealWithHtml`/`dealwITHNoHtml` 的唯一入口；仍会发请求但不再删记录/文件） |

实现细节：

- 插入前会保留/补齐 `.locals`，至少给 `v0` 留出寄存器；若方法只有 `.registers` 会报错要求手动处理。
- 每个打过补丁的方法会插入 `# patch_smali.py` 注释标记，重复运行会打印
  `skipped(already patched)`，不会重复粘贴指令。
- 原有指令保留在插入的 `return` 之后（不可达），便于对照，不影响 dalvik 校验。
- 指令位于 `return` 之前，原有 `.line` 调试信息不影响运行。

## 3. 重打包结果（本机）

按 [`01-unpack.md`](01-unpack.md) 的步骤组装工作区后：

```bash
# 1) Manifest 去壳入口
python tools/classstudy/manifest_patch.py repack_ws

# 2) 打补丁（6/6 patched；再跑一次 0 修改）
python tools/classstudy/patch_smali.py repack_ws --smali-dir smali_classes2

# 3) 打包 + 测试密钥签名
apktool b repack_ws -o patched_unsigned.apk
jarsigner -sigalg SHA256withRSA -digestalg SHA-256 \
  -keystore classstudy-debug.jks -storepass android -keypass android \
  -signedjar patched_signed.apk patched_unsigned.apk classstudy
```

结果：`patched_unsigned.apk` 29,541,107 字节，`patched_signed.apk` 29,707,657 字节；
`jarsigner -verify` 通过（仅自签名证书链警告）。**未在平板或模拟器上安装运行**，
本机没有 adb / LDPlayer / Android SDK 设备，仅验证了 smali 重编译、资源打包与签名完整性。

实测 `patch_smali.py` 补丁前的 smali 结构：`VerifyResultUtil.getStatus` 有 `.locals 2`；
`PermitStatusData` 两个 getter 均为 `iget-boolean v0`；`FileCheckService.handleResourceMd5`
为 private 方法且是后台复查唯一入口，插入 `return-void` 合法。

## 4. 不能上平板的结论不变

- 平板已装原版 `CN=student` 签名，改包签名不同，Android 拒绝覆盖安装。
- 平板不能卸载、不能自行安装，且无 root/ADB/MDM。
- 原包 SecNeo 完整性校验（`assets/meta-data/rsa.sig`、`libDexHelper.so` 的
  `__b_a_n_g_c_l_e__check1234567_`）在 dex 被修改后会拒绝启动；本地实验包移除了这些组件，
  不能作为正式包发布。
- 服务端接口仍受严格 TLS + 登录 token 保护，本地补丁只适合测试环境验证逻辑。

因此在现场平板上可落地的仍是现有劫持管线（80 端口明文图片/视频替换 + DNS/443 分流），
本次未修改 `hotspot-redirect.js` 的 `interceptDomains`、`readerHosts`、`passthroughHosts` 配置。
