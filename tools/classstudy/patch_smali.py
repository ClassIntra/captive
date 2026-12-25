#!/usr/bin/env python3
"""
patch_smali.py — 对脱壳后的 smali 工作区打补丁（路线 2/3）

目标（com.iflytek.classstudy 6.0.1.3）：
  1. VerifyResultUtil.getStatus            -> 恒返回 0（审核通过），绕过安全审核拦截
  2. ResourceDetailPresenter.checkFile     -> 恒返回 true（目录内文件 MD5 校验通过）
  3. ResourceDetailPresenter.lambda$checkFileMd5$47$... -> 恒返回 Boolean.TRUE（跳过启动时删除异常文件）
  4. FileCheckService.handleResourceMd5    -> 直接 return（关闭延迟/后台 MD5 复查）
  5. PermitStatusData.isIfPermitComments / isIfPermitShare -> 恒返回 true（放开评论/分享）

用法：
  python patch_smali.py <apktool_workspace>
工作区里应包含：
  smali_classes2/com/iflytek/classstudy/{util/VerifyResultUtil,
      ui/resourcedetail/ResourceDetailPresenter,
      data/model/PermitStatusData,
      service/FileCheckService}.smali
补丁可重复执行（已有 return 的方法会跳过并在结果里标记 skipped）。
"""
import argparse
import os
import re
import sys

PATCHES = [
    {
        "file": "util/VerifyResultUtil.smali",
        "method": "getStatus",
        "desc": "-> 恒返回 0 (STATUS_PASS)",
        "body": "    const/4 v0, 0x0\n\n    return v0\n",
        "needs_v0": True,
    },
    {
        "file": "ui/resourcedetail/ResourceDetailPresenter.smali",
        "method": "checkFile",
        "desc": "-> 恒返回 true",
        "body": "    const/4 v0, 0x1\n\n    return v0\n",
        "needs_v0": True,
    },
    {
        "file": "ui/resourcedetail/ResourceDetailPresenter.smali",
        "method": "lambda$checkFileMd5$47$ResourceDetailPresenter",
        "desc": "-> 恒返回 Boolean.TRUE",
        "body": "    sget-object v0, Ljava/lang/Boolean;->TRUE:Ljava/lang/Boolean;\n\n    return-object v0\n",
        "needs_v0": True,
    },
    {
        "file": "data/model/PermitStatusData.smali",
        "method": "isIfPermitComments",
        "desc": "-> 恒返回 true",
        "body": "    const/4 v0, 0x1\n\n    return v0\n",
        "needs_v0": True,
    },
    {
        "file": "data/model/PermitStatusData.smali",
        "method": "isIfPermitShare",
        "desc": "-> 恒返回 true",
        "body": "    const/4 v0, 0x1\n\n    return v0\n",
        "needs_v0": True,
    },
    {
        "file": "service/FileCheckService.smali",
        "method": "handleResourceMd5",
        "desc": "-> 直接 return-void（关闭后台 MD5 复查）",
        "body": "    return-void\n",
        "needs_v0": False,
    },
]

METHOD_RE = re.compile(
    r"(?m)^\.method\b[^\n]*?\b(?P<name>[A-Za-z0-9_$]+)\((?P<args>[^)]*)\)(?P<ret>[^\s]+)\s*\n"
    r"(?P<body>.*?)^\.end method\s*$",
    re.S,
)


def patch_method(text, patch):
    found = None
    for m in METHOD_RE.finditer(text):
        if m.group("name") == patch["method"]:
            found = m
            break
    if found is None:
        raise ValueError(f"未找到方法 {patch['method']}")

    body = found.group("body")
    marker = "    # patch_smali.py\n"
    if marker in body:
        return text, "skipped(already patched)"

    lines = body.splitlines(keepends=True)
    # 调整 .locals，保证 v0 可用；并找到指令插入点（.locals 行之后）
    insert_at = None
    for idx, line in enumerate(lines):
        m = re.match(r"^\s*\.locals\s+(\d+)\s*$", line)
        if m:
            n = int(m.group(1))
            if patch["needs_v0"] and n < 1:
                lines[idx] = line.replace(m.group(1), "1")
            insert_at = idx + 1
            break
    if insert_at is None:
        if patch["needs_v0"]:
            raise ValueError(f"{patch['method']} 缺少 .locals 行，需手动确认寄存器")
        # 没有 .locals 的抽象/原生方法不处理
        raise ValueError(f"{patch['method']} 缺少 .locals 行")

    new_lines = lines[:insert_at] + [marker, patch["body"]] + lines[insert_at:]
    new_body = "".join(new_lines)
    # 清理多余空行
    new_body = re.sub(r"\n{3,}", "\n\n", new_body)
    new_body = new_body.lstrip("\n")
    new_method = text[found.start():found.start("body")] + new_body + "\n.end method"
    new_text = text[: found.start()] + new_method + text[found.end():]
    return new_text, "patched"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("workspace", help="apktool 解包目录")
    ap.add_argument("--smali-dir", default="smali_classes2", help="业务 dex 的 smali 目录（默认 smali_classes2）")
    args = ap.parse_args()

    root = os.path.join(args.workspace, args.smali_dir, "com", "iflytek", "classstudy")
    if not os.path.isdir(root):
        sys.exit(f"找不到目录: {root}")

    changed = 0
    for p in PATCHES:
        path = os.path.join(root, p["file"].replace("/", os.sep))
        if not os.path.exists(path):
            sys.exit(f"找不到 smali 文件: {path}")
        text = open(path, encoding="utf-8").read()
        new_text, state = patch_method(text, p)
        if state == "patched":
            open(path, "w", encoding="utf-8", newline="\n").write(new_text)
            changed += 1
        print(f"[{state}] {p['file']} :: {p['method']} {p['desc']}")
    print(f"完成：{len(PATCHES)} 项中修改 {changed} 项")


if __name__ == "__main__":
    main()
