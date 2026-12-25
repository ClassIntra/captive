# 01 · 去壳与改包（路线 1）

目标 APK：`classstudy_6.0.1.3.xkt.apk`（`com.iflytek.classstudy` v6.0.1.3，SecNeo 加固）。

## 1. 壳结构

APK 根目录只有一个 `classes.dex`（24,642,532 字节），它不是普通 dex，而是 SecNeo 的
「桩 dex + dexdata0 容器」：

- `0x43dc` 起为内嵌的 **dex1** payload，长度 `0x177c000`；payload 的 `0x70` 字节头之后插入了
  `0x1000` 字节填充，需要跳过；
- dex1 的 `0x82a000` 起又内嵌了 **dex2**；dex2 内部的 `string_ids` 等偏移以 dex2 起点为基准，
  需要切出来重建 header / string_ids / map_list / checksum；
- dex2 才是业务代码所在（`com.iflytek.classstudy.*`、`com.iflytek.fsp.shield.*` 等），
  dex1 是宿主与依赖库（6716 类）。

`unpack_dex.py` 已把这两个偏移、表布局与字符串池重建逻辑固化，并对 6.0.1.3 的表边界做断言；
输入不是该版本时会直接报错，避免产出损坏 dex。

## 2. 重建 dex

```bash
python tools/classstudy/unpack_dex.py classstudy_6.0.1.3.xkt.apk --out-dir out
```

输出（本机复现结果）：

| 文件 | 大小 | SHA-256 |
|---|---|---|
| `out/classes.dex`（原壳） | 24,642,532 | `a57c881337de76c3923e42b0cae3b118a8c654079286d3fcfaaf5d528d01402e` |
| `out/dex1_classstudy_dex.dex` | 24,621,168 | `4ce1cf8c4321734aa3ee57def79fc7ab69a14213e7e3961daec3f6cf87ce608e` |
| `out/dex2_standalone.dex` | 16,060,640 | `2f88713a505242db9661212d9233a13716727dbba795a128d3123abb6379c974` |

重建后的 dex 可被 jadx 1.5.7 反编译（dex2 共 3165 个类，业务类约 262 个）以及 apktool/baksmali
反汇编。dex1：`SIDS=0x70`、`NSTR=62616`、`DATA=0x18bdd0`、`NCLASS=6716`；dex2：`NSTR=33924`、
`POOL=0xfd704`、`B=0x82a000`。这些常量已写在脚本里。

## 3. 反汇编为 smali

两种方式等价，任选其一：

```bash
# 方式 A：分别把 dex 打成只含 classes.dex 的 zip，再交给 apktool 反汇编
apktool d -f -r -o dex1_apktool dex1.zip
apktool d -f -r -o dex2_apktool dex2.zip

# 方式 B：baksmali
baksmali d out/dex1_classstudy_dex.dex -o dex1_apktool/smali
baksmali d out/dex2_standalone.dex -o dex2_apktool/smali
```

## 4. 组装 apktool 工作区

```bash
apktool d -f classstudy_6.0.1.3.xkt.apk -o repack_ws
```

然后替换壳内容：

```bash
# 1) 删除壳产物/壳 dex
rm -f repack_ws/classes.dex
rm -rf repack_ws/assets/meta-data
rm -f repack_ws/lib/arm64-v8a/libDexHelper.so

# 2) 放入脱壳后的两个 dex 的 smali
cp -r dex1_apktool/smali repack_ws/smali
cp -r dex2_apktool/smali repack_ws/smali_classes2
```

说明：

- `assets/meta-data/{manifest.mf,rsa.pub,rsa.sig}` 与 `lib/arm64-v8a/libDexHelper.so` 属于 SecNeo
  的完整性校验/加载组件。本地实验包里已移除它们，否则壳入口会尝试校验被修改的 dex；
  但这也意味着该包**只适合静态分析与有测试设备的场景**，不是可上线产物。
- `smali` 为 dex1（6716 个文件），`smali_classes2` 为 dex2（3165 个文件）。`patch_smali.py`
  默认业务目录是 `smali_classes2`，如文件名不同用 `--smali-dir` 指定。

## 5. 改 Manifest 与打补丁

```bash
python tools/classstudy/manifest_patch.py repack_ws
python tools/classstudy/patch_smali.py repack_ws --smali-dir smali_classes2
```

`manifest_patch.py` 做三件事：

- 去掉 `android:appComponentFactory="com.secneo.apkwrapper.AP"`；
- `android:name="com.secneo.apkwrapper.AW"` → `com.iflytek.classstudy.App`；
- 删除 `com.secneo.apkwrapper.CP` 的 `<provider>`（authority `com.iflytek.classstudy.CP`）。

`patch_smali.py` 的 6 个补丁点见 [`03-features-permissions.md`](03-features-permissions.md)，
可重复执行（已打过会打印 `skipped`）。

## 6. 重新打包与签名

```bash
apktool b repack_ws -o patched_unsigned.apk

keytool -genkeypair -keystore classstudy-debug.jks -storepass android -keypass android \
  -alias classstudy -keyalg RSA -keysize 2048 -validity 10000 \
  -dname "CN=classstudy-patch, O=local, C=CN"

jarsigner -sigalg SHA256withRSA -digestalg SHA-256 \
  -keystore classstudy-debug.jks -storepass android -keypass android \
  -signedjar patched_signed.apk patched_unsigned.apk classstudy

jarsigner -verify patched_signed.apk
```

本机实际结果：`patched_unsigned.apk` 29,541,107 字节，`patched_signed.apk` 29,707,657 字节；
`jarsigner -verify` 通过（仅提示自签名证书链不受信，属预期）。APK 未提交到仓库，可用上述
步骤复现；本机没有 adb / 模拟器，因此没有做安装与运行验证。

## 7. 为什么不能直接装到平板

1. **签名不一致**：原包证书为 `CN=student`（SHA-256 `D2:42:D5:AF:...:BF:90`），重打包必须换签，
   Android 不允许不同签名的 APK 覆盖安装；平板又不能卸载现有 App。
2. **SecNeo 完整性校验**：`libDexHelper.so` 内含完整性检查符号（`__b_a_n_g_c_l_e__check1234567_`）
   并读取 `/proc/self/maps` 做反调试，原包还附带 `assets/meta-data/rsa.sig`；修改 dex 后原壳会拒绝加载。
3. **现场无 root / ADB / MDM**，无法 adb install、pm uninstall 或绕过签名校验。

因此路线 1 的产物定位为：**可复现的静态分析/测试环境改包**，用于验证补丁逻辑与给路线 2/3
提供 smali 证据；实际平板侧仍依赖现有的 80 端口资源替换与 DNS/443 劫持管线（配置未改动）。
