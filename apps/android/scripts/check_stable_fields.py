#!/usr/bin/env python3
"""Verify every DEX static field reference to Compose's $stable:I resolves in the class hierarchy.

    python3 check_stable_fields.py <apk> [mapping.txt]

Fails with retraced class names if any release APK contains a dangling $stable reference
(which otherwise crashes at runtime with NoSuchFieldError).
"""
from __future__ import annotations

import pathlib
import struct
import sys
import zipfile


def read_uleb128(data: bytes, pos: int) -> tuple[int, int]:
    result = 0
    shift = 0
    while True:
        byte = data[pos]
        pos += 1
        result |= (byte & 0x7F) << shift
        if not (byte & 0x80):
            return result, pos
        shift += 7


def parse_dex(buf: bytes) -> tuple[set[str], set[str], dict[str, str]]:
    str_cnt, str_off = struct.unpack_from('<II', buf, 56)
    type_cnt, type_off = struct.unpack_from('<II', buf, 64)
    fld_cnt, fld_off = struct.unpack_from('<II', buf, 80)
    cls_cnt, cls_off = struct.unpack_from('<II', buf, 96)

    strings = []
    for i in range(str_cnt):
        off = struct.unpack_from('<I', buf, str_off + i * 4)[0]
        _, start = read_uleb128(buf, off)
        end = buf.index(0, start)
        strings.append(buf[start:end].decode('utf-8', 'replace'))

    types = [strings[struct.unpack_from('<I', buf, type_off + i * 4)[0]] for i in range(type_cnt)]

    stable_refs: set[str] = set()
    stable_field_indices: dict[int, str] = {}
    for i in range(fld_cnt):
        cidx, tidx, nidx = struct.unpack_from('<HHI', buf, fld_off + i * 8)
        if strings[nidx] == '$stable' and types[tidx] == 'I':
            owner = types[cidx]
            stable_refs.add(owner)
            stable_field_indices[i] = owner

    defined_stable: set[str] = set()
    superclasses: dict[str, str] = {}
    for i in range(cls_cnt):
        cidx, _, sidx, _, _, _, cdata_off, _ = struct.unpack_from('<IIIIIIII', buf, cls_off + i * 32)
        cname = types[cidx]
        if sidx != 0xFFFFFFFF:
            superclasses[cname] = types[sidx]
        if cdata_off == 0:
            continue
        pos = cdata_off
        sf_cnt, pos = read_uleb128(buf, pos)
        _, pos = read_uleb128(buf, pos)
        _, pos = read_uleb128(buf, pos)
        _, pos = read_uleb128(buf, pos)
        fidx = 0
        for _ in range(sf_cnt):
            diff, pos = read_uleb128(buf, pos)
            _, pos = read_uleb128(buf, pos)
            fidx += diff
            if fidx in stable_field_indices:
                defined_stable.add(stable_field_indices[fidx])

    return stable_refs, defined_stable, superclasses


def load_mapping(path: pathlib.Path | None) -> dict[str, str]:
    if path is None or not path.is_file():
        return {}
    mapping: dict[str, str] = {}
    for line in path.read_text(encoding='utf-8', errors='replace').splitlines():
        if line and not line.startswith((' ', '#', '\t')) and ' -> ' in line:
            original, obfuscated = line.rstrip(':').split(' -> ', 1)
            mapping['L' + obfuscated.replace('.', '/') + ';'] = original
    return mapping


def main() -> int:
    if len(sys.argv) < 2:
        print('usage: check_stable_fields.py <apk> [mapping.txt]', file=sys.stderr)
        return 2
    apk_path = pathlib.Path(sys.argv[1])
    mapping_path = pathlib.Path(sys.argv[2]) if len(sys.argv) > 2 else None
    mapping = load_mapping(mapping_path)

    all_refs: set[str] = set()
    all_defined: set[str] = set()
    all_super: dict[str, str] = {}
    with zipfile.ZipFile(apk_path) as apk:
        dex_names = sorted(name for name in apk.namelist() if name.startswith('classes') and name.endswith('.dex'))
        if not dex_names:
            raise SystemExit(f'no DEX files found in {apk_path}')
        for name in dex_names:
            refs, defined, supers = parse_dex(apk.read(name))
            all_refs |= refs
            all_defined |= defined
            all_super.update(supers)

    def has_stable(cls: str) -> bool:
        cur: str | None = cls
        seen: set[str] = set()
        while cur and cur not in seen:
            seen.add(cur)
            if cur in all_defined:
                return True
            cur = all_super.get(cur)
        return False

    missing = sorted(cls for cls in all_refs if not has_stable(cls))
    print(f'{apk_path.name}: {len(dex_names)} dex, {len(all_refs)} $stable refs, {len(all_defined)} defined, {len(missing)} missing')
    if missing:
        for cls in missing[:40]:
            original = mapping.get(cls, '')
            suffix = f' ({original})' if original else ''
            print(f'  missing $stable: {cls}{suffix}', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
