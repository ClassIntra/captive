#!/usr/bin/env python3
"""
manifest_patch.py — 去掉 AndroidManifest.xml 里的 SecNeo 壳入口（仅改包实验用）

原始 APK 的 application 指向 com.secneo.apkwrapper.AW / AP，并带一个 SecNeo 的
ContentProvider（authorities=com.iflytek.classstudy.CP）。脱壳后业务代码在
com.iflytek.classstudy.App，因此重打包前需要把壳入口替换掉：

  - 删除 android:appComponentFactory="com.secneo.apkwrapper.AP"
  - android:name="com.secneo.apkwrapper.AW" -> "com.iflytek.classstudy.App"
  - 删除 SecNeo 的 <provider ... com.secneo.apkwrapper.CP .../>

注意：这只能让重打包 APK 在静态分析/测试环境里指向业务入口。原包还带
assets/meta-data/{manifest.mf,rsa.pub,rsa.sig} 与 libDexHelper.so 的完整性校验，
且重签名后与平板已装版本签名不同，改包产物不能覆盖安装到平板（详见文档）。

用法：
  python manifest_patch.py <apktool_workspace>
"""
import argparse
import os
import re
import sys


def patch_manifest(text: str) -> str:
    text = text.replace(' android:appComponentFactory="com.secneo.apkwrapper.AP"', "")
    text = text.replace(
        'android:name="com.secneo.apkwrapper.AW"',
        'android:name="com.iflytek.classstudy.App"',
    )
    # SecNeo provider 可能单行或多行
    text = re.sub(
        r"\n\s*<provider\b[^>]*com\.secneo\.apkwrapper\.CP[^>]*/>",
        "",
        text,
    )
    if "secneo" in text.lower():
        leftovers = [l.strip() for l in text.splitlines() if "secneo" in l.lower()]
        raise ValueError("仍存在 secneo 引用: " + " | ".join(leftovers))
    return text


def main():
    ap = argparse.ArgumentParser(description="修改 AndroidManifest.xml 去掉 SecNeo 入口")
    ap.add_argument("workspace", help="apktool 解包目录")
    args = ap.parse_args()
    path = os.path.join(args.workspace, "AndroidManifest.xml")
    if not os.path.exists(path):
        sys.exit(f"找不到 {path}")
    text = open(path, encoding="utf-8").read()
    new_text = patch_manifest(text)
    if new_text == text:
        print("[skipped] AndroidManifest.xml 已经是业务入口")
        return
    open(path, "w", encoding="utf-8", newline="\n").write(new_text)
    print("[patched] AndroidManifest.xml：SecNeo 入口已替换为 com.iflytek.classstudy.App")


if __name__ == "__main__":
    main()
