#!/usr/bin/env python3
"""
unpack_dex.py — 从 com.iflytek.classstudy 6.0.1.3 的 SecNeo 壳 classes.dex 静态重建两份 DEX

背景（6.0.1.3.xkt）：
  - APK 只带一个 classes.dex，它其实是 SecNeo 的「桩 dex + dexdata0 容器」；
  - 容器内 0x43dc 起是内嵌的 dex1（payload 头部插入了 0x1000 字节填充，需要跳过）；
  - dex1 尾部 0x82a000 起又嵌了 dex2（其内部 table 偏移以 dex2 起点 0 为基准），
    需要把这段切成独立 dex 并重建 header/string_ids/map/校验和。

用法：
  python unpack_dex.py classstudy_6.0.1.3.xkt.apk --out-dir out
产物：
  out/dex1_classstudy_dex.dex   （完整 dex1，6716 类，可反编译）
  out/dex2_standalone.dex       （独立 dex2，3165 类，含 com.iflytek.classstudy 业务类）
  out/classes.dex               （从 APK 取出的原始壳 dex）

脚本硬编码了 6.0.1.3 的偏移/数量；输入不匹配时会直接报错，避免静默产出坏文件。
"""
import argparse
import hashlib
import io
import os
import struct
import sys
import zipfile
import zlib

# ---- dex1（SecNeo dexdata0 内嵌主 dex）----
PAYLOAD_OFF = 0x43DC
PAYLOAD_LEN = 0x177C000
HEADER_INSERT_LEN = 0x1000

DEX1_N_STRINGS = 62616
DEX1_N_TYPES = 8460
DEX1_N_PROTOS = 14520
DEX1_N_FIELDS = 53597
DEX1_N_METHODS = 64889
DEX1_N_CLASSES = 6716
DEX1_SIDS_OFF = 0x70
DEX1_TYPE_OFF = 0x3D2D0
DEX1_PROTO_OFF = 0x45700
DEX1_FIELD_OFF = 0x6FFA0
DEX1_METHOD_OFF = 0xD8A88
DEX1_CLASS_OFF = 0x157650
DEX1_DATA_OFF = 0x18BDD0

# ---- dex2（嵌在 dex1 的 0x82a000 处）----
DEX2_BODY_OFF = 0x82A000
DEX2_N_STRINGS = 33924
DEX2_STRING_IDS_OFF = 0x70
DEX2_N_TYPES = 4495
DEX2_TYPE_OFF = 0x21280
DEX2_N_PROTOS = 5374
DEX2_PROTO_OFF = 0x258BC
DEX2_N_FIELDS = 65208
DEX2_FIELD_OFF = 0x354A4
DEX2_N_METHODS = 24608
DEX2_METHOD_OFF = 0xB4A64
DEX2_N_CLASSES = 3165
DEX2_CLASS_OFF = 0xE4B64
DEX2_POOL_OFF = 0xFD704


def uleb128(p, o, limit=None):
    r = 0
    s = 0
    for i in range(5):
        if limit is not None and o + i >= limit:
            return None, 0
        b = p[o + i]
        r |= (b & 0x7F) << s
        if not (b & 0x80):
            return r, i + 1
        s += 7
    raise ValueError(f"bad uleb128 at 0x{o:x}")


def mutf8_item_size(p, o, limit=None):
    ln, kl = uleb128(p, o, limit)
    if ln is None or ln > 0xFFFF:
        return None
    i = o + kl
    units = 0
    while units < ln:
        if limit is not None and i >= limit:
            return None
        b = p[i]
        if b < 0x80:
            i += 1
        elif (b & 0xE0) == 0xC0:
            i += 2
        elif (b & 0xF0) == 0xE0:
            i += 3
        else:
            return None
        units += 1
    if limit is not None and i >= limit:
        return None
    if p[i] != 0:
        return None
    return i + 1 - o


def write_header_and_checksums(dex, map_off, file_size, data_off, counts_offsets):
    hdr = bytearray(0x70)
    hdr[0:8] = b"dex\n035\x00"
    struct.pack_into("<I", hdr, 0x20, file_size)
    struct.pack_into("<I", hdr, 0x24, 0x70)
    struct.pack_into("<I", hdr, 0x28, 0x12345678)
    struct.pack_into("<I", hdr, 0x34, map_off)
    struct.pack_into("<II", hdr, 0x38, counts_offsets["strings"], counts_offsets["strings_off"])
    struct.pack_into("<II", hdr, 0x40, counts_offsets["types"], counts_offsets["types_off"])
    struct.pack_into("<II", hdr, 0x48, counts_offsets["protos"], counts_offsets["protos_off"])
    struct.pack_into("<II", hdr, 0x50, counts_offsets["fields"], counts_offsets["fields_off"])
    struct.pack_into("<II", hdr, 0x58, counts_offsets["methods"], counts_offsets["methods_off"])
    struct.pack_into("<II", hdr, 0x60, counts_offsets["classes"], counts_offsets["classes_off"])
    struct.pack_into("<II", hdr, 0x68, file_size - data_off, data_off)
    dex[0:0x70] = hdr
    dex[0x0C:0x20] = b"\x00" * 20
    dex[0x0C:0x20] = hashlib.sha1(bytes(dex[0x20:])).digest()
    struct.pack_into("<I", dex, 0x08, zlib.adler32(bytes(dex[0x0C:])) & 0xFFFFFFFF)


def build_dex1(shell_dex: bytes) -> bytes:
    if shell_dex[0:8] != b"dex\n035\x00":
        raise ValueError("输入不是 dex（magic 不匹配）")
    payload = shell_dex[PAYLOAD_OFF:PAYLOAD_OFF + PAYLOAD_LEN]
    if len(payload) != PAYLOAD_LEN:
        raise ValueError("classes.dex 长度不足，可能不是 6.0.1.3 的 SecNeo 容器")
    # payload 头 0x70 字节不是原始 dex header（壳内被抹掉/改写），下面会重写 header，
    # 只保留 0x70 之后的数据体并跳过 0x1000 字节插入填充。
    dex = bytearray(payload[:0x70] + payload[0x70 + HEADER_INSERT_LEN:])
    if DEX1_METHOD_OFF + DEX1_N_METHODS * 8 != DEX1_CLASS_OFF:
        raise AssertionError("dex1 表布局校验失败")
    if DEX1_CLASS_OFF + DEX1_N_CLASSES * 32 != DEX1_DATA_OFF:
        raise AssertionError("dex1 class_defs 布局校验失败")

    limit = len(dex)
    starts = []
    o = DEX1_DATA_OFF
    while len(starts) < DEX1_N_STRINGS:
        sz = mutf8_item_size(dex, o, limit)
        if sz is None:
            break
        starts.append(o)
        o += sz
    if len(starts) != DEX1_N_STRINGS:
        raise ValueError(f"dex1 字符串池数量不符: {len(starts)} != {DEX1_N_STRINGS}")
    for i, off in enumerate(starts):
        struct.pack_into("<I", dex, DEX1_SIDS_OFF + 4 * i, off)

    map_off = (len(dex) + 3) & ~3
    dex.extend(b"\x00" * (map_off - len(dex)))
    items = [
        (0x0000, 1, 0),
        (0x0001, DEX1_N_STRINGS, DEX1_SIDS_OFF),
        (0x0002, DEX1_N_TYPES, DEX1_TYPE_OFF),
        (0x0003, DEX1_N_PROTOS, DEX1_PROTO_OFF),
        (0x0004, DEX1_N_FIELDS, DEX1_FIELD_OFF),
        (0x0005, DEX1_N_METHODS, DEX1_METHOD_OFF),
        (0x0006, DEX1_N_CLASSES, DEX1_CLASS_OFF),
        (0x2002, DEX1_N_STRINGS, DEX1_DATA_OFF),
        (0x1000, 1, map_off),
    ]
    buf = struct.pack("<I", len(items))
    for t, n, off in items:
        buf += struct.pack("<HHII", t, 0, n, off)
    dex.extend(buf)

    write_header_and_checksums(
        dex,
        map_off,
        len(dex),
        DEX1_DATA_OFF,
        {
            "strings": DEX1_N_STRINGS,
            "strings_off": DEX1_SIDS_OFF,
            "types": DEX1_N_TYPES,
            "types_off": DEX1_TYPE_OFF,
            "protos": DEX1_N_PROTOS,
            "protos_off": DEX1_PROTO_OFF,
            "fields": DEX1_N_FIELDS,
            "fields_off": DEX1_FIELD_OFF,
            "methods": DEX1_N_METHODS,
            "methods_off": DEX1_METHOD_OFF,
            "classes": DEX1_N_CLASSES,
            "classes_off": DEX1_CLASS_OFF,
        },
    )
    return bytes(dex)


def build_dex2(dex1: bytes) -> bytes:
    body = bytearray(dex1[DEX2_BODY_OFF:])
    if len(body) < DEX2_POOL_OFF:
        raise ValueError("dex1 中未找到 dex2 区间")
    # sanity: type_ids 引用的字符串索引必须都在范围内（type_id_item 为 4 字节 descriptor_idx）
    for i in range(64):
        si = struct.unpack_from("<I", dex1, DEX2_BODY_OFF + DEX2_TYPE_OFF + 4 * i)[0]
        if si >= DEX2_N_STRINGS:
            raise ValueError("dex2 type_ids 越界，偏移假设不成立")
    # 重写 string_ids 为相对 dex2 起点的 offset
    limit = len(body)
    offs = []
    o = DEX2_POOL_OFF
    for _ in range(DEX2_N_STRINGS):
        sz = mutf8_item_size(body, o, limit)
        if sz is None:
            raise ValueError(f"dex2 字符串池解析失败 @0x{o:x}")
        offs.append(o)
        o += sz
    for i, off in enumerate(offs):
        struct.pack_into("<I", body, DEX2_STRING_IDS_OFF + 4 * i, off)
    data_off = (o + 3) & ~3

    L = len(body)
    map_off = (L + 3) & ~3
    if map_off > L:
        body.extend(b"\x00" * (map_off - L))
    items = [
        (0x0000, 1, 0),
        (0x0001, DEX2_N_STRINGS, DEX2_STRING_IDS_OFF),
        (0x0002, DEX2_N_TYPES, DEX2_TYPE_OFF),
        (0x0003, DEX2_N_PROTOS, DEX2_PROTO_OFF),
        (0x0004, DEX2_N_FIELDS, DEX2_FIELD_OFF),
        (0x0005, DEX2_N_METHODS, DEX2_METHOD_OFF),
        (0x0006, DEX2_N_CLASSES, DEX2_CLASS_OFF),
        (0x2002, DEX2_N_STRINGS, DEX2_POOL_OFF),
        (0x1000, 1, map_off),
    ]
    buf = struct.pack("<I", len(items))
    for t, n, off in items:
        buf += struct.pack("<HHII", t, 0, n, off)
    body.extend(buf)
    file_size = len(body)

    write_header_and_checksums(
        body,
        map_off,
        file_size,
        data_off,
        {
            "strings": DEX2_N_STRINGS,
            "strings_off": DEX2_STRING_IDS_OFF,
            "types": DEX2_N_TYPES,
            "types_off": DEX2_TYPE_OFF,
            "protos": DEX2_N_PROTOS,
            "protos_off": DEX2_PROTO_OFF,
            "fields": DEX2_N_FIELDS,
            "fields_off": DEX2_FIELD_OFF,
            "methods": DEX2_N_METHODS,
            "methods_off": DEX2_METHOD_OFF,
            "classes": DEX2_N_CLASSES,
            "classes_off": DEX2_CLASS_OFF,
        },
    )
    return bytes(body)


def main():
    ap = argparse.ArgumentParser(description="重建 classstudy 6.0.1.3 的 dex1/dex2")
    ap.add_argument("apk", help="classstudy_6.0.1.3.xkt.apk")
    ap.add_argument("--out-dir", default="classstudy_unpacked")
    args = ap.parse_args()

    os.makedirs(args.out_dir, exist_ok=True)
    with zipfile.ZipFile(args.apk) as z:
        shell = z.read("classes.dex")
    open(os.path.join(args.out_dir, "classes.dex"), "wb").write(shell)
    print(f"shell classes.dex: {len(shell)} bytes sha256={hashlib.sha256(shell).hexdigest()}")

    dex1 = build_dex1(shell)
    p1 = os.path.join(args.out_dir, "dex1_classstudy_dex.dex")
    open(p1, "wb").write(dex1)
    print(f"dex1: {p1} {len(dex1)} bytes sha256={hashlib.sha256(dex1).hexdigest()}")

    dex2 = build_dex2(dex1)
    p2 = os.path.join(args.out_dir, "dex2_standalone.dex")
    open(p2, "wb").write(dex2)
    print(f"dex2: {p2} {len(dex2)} bytes sha256={hashlib.sha256(dex2).hexdigest()}")


if __name__ == "__main__":
    main()
