"""Cuts the two Song faces the iPhone app ships out of Noto Serif SC (SIL OFL 1.1).

    python -I tools/subset_song.py <NotoSerifSC-VF.ttf> Fonts

Takes the 3755 everyday characters of GB 2312 level 1, ASCII and Latin-1, Chinese punctuation and every character
written in the app's own sources, at weight 400 and 700. Needs nothing beyond the standard library.
The faces are renamed "Pinkie Song": a cut font is a modified one under the licence.
"""
import os
import struct
import sys

AXIS_MIN, AXIS_MAX = 200, 900


def read_tables(data):
    count = struct.unpack(">H", data[4:6])[0]
    tables = {}
    for i in range(count):
        tag, _, offset, length = struct.unpack(">4sIII", data[12 + 16 * i:28 + 16 * i])
        tables[tag.decode("latin1")] = data[offset:offset + length]
    return tables


def read_cmap(table):
    count = struct.unpack(">H", table[2:4])[0]
    for i in range(count):
        platform, encoding, offset = struct.unpack(">HHI", table[4 + 8 * i:12 + 8 * i])
        if (platform, encoding) == (3, 10) and struct.unpack(">H", table[offset:offset + 2])[0] == 12:
            groups = struct.unpack(">I", table[offset + 12:offset + 16])[0]
            found = {}
            for g in range(groups):
                first, last, glyph = struct.unpack(">III", table[offset + 16 + 12 * g:offset + 28 + 12 * g])
                for code in range(first, last + 1):
                    found[code] = glyph + code - first
            return found
    raise SystemExit("no format 12 character map")


def wanted_characters(sources):
    chars = {chr(c) for c in range(0x20, 0x7F)} | {chr(c) for c in range(0xA0, 0x100)}
    chars |= set("·…—–‘’“”•×÷±°→←↑↓✓℃‰§№")
    chars |= {chr(c) for c in range(0x3000, 0x3040)}
    chars |= {chr(c) for c in range(0xFF01, 0xFF5F)} | {"￥"}
    # GB 2312 level 1 sits in rows 16 to 55.
    for high in range(0xB0, 0xD8):
        for low in range(0xA1, 0xFF):
            try:
                chars.add(bytes((high, low)).decode("gb2312"))
            except UnicodeDecodeError:
                pass
    for folder, _, files in os.walk(sources):
        for name in files:
            if name.endswith(".swift"):
                with open(os.path.join(folder, name), encoding="utf-8") as handle:
                    chars |= {c for c in handle.read() if ord(c) >= 0x20}
    return sorted(ord(c) for c in chars if ord(c) < 0xFFFF)


class Source:
    def __init__(self, path):
        with open(path, "rb") as handle:
            self.tables = read_tables(handle.read())
        t = self.tables
        self.count = struct.unpack(">H", t["maxp"][4:6])[0]
        long_loca = struct.unpack(">h", t["head"][50:52])[0] == 1
        if long_loca:
            self.loca = struct.unpack(">%dI" % (self.count + 1), t["loca"][:4 * (self.count + 1)])
        else:
            self.loca = [v * 2 for v in struct.unpack(">%dH" % (self.count + 1), t["loca"][:2 * (self.count + 1)])]
        metrics = struct.unpack(">H", t["hhea"][34:36])[0]
        self.hmtx = []
        for g in range(self.count):
            if g < metrics:
                self.hmtx.append(struct.unpack(">Hh", t["hmtx"][4 * g:4 * g + 4]))
            else:
                at = 4 * metrics + 2 * (g - metrics)
                self.hmtx.append((self.hmtx[metrics - 1][0], struct.unpack(">h", t["hmtx"][at:at + 2])[0]))
        gvar = t["gvar"]
        _, _, axes, shared, shared_at, glyphs, flags, data_at = struct.unpack(">HHHHIHHI", gvar[:20])
        assert axes == 1 and glyphs == self.count
        self.shared = [struct.unpack(">h", gvar[shared_at + 2 * i:shared_at + 2 * i + 2])[0] / 16384 for i in range(shared)]
        if flags & 1:
            offsets = struct.unpack(">%dI" % (glyphs + 1), gvar[20:20 + 4 * (glyphs + 1)])
        else:
            offsets = [v * 2 for v in struct.unpack(">%dH" % (glyphs + 1), gvar[20:20 + 2 * (glyphs + 1)])]
        self.gvar_offsets = [data_at + o for o in offsets]

    def glyph(self, index):
        return self.tables["glyf"][self.loca[index]:self.loca[index + 1]]

    def axis(self, weight):
        """The axis position after the font's own bend (avar)."""
        value = (weight - AXIS_MIN) / (AXIS_MAX - AXIS_MIN)
        avar = self.tables.get("avar")
        if not avar:
            return value
        pairs = struct.unpack(">H", avar[8:10])[0]
        points = [tuple(v / 16384 for v in struct.unpack(">hh", avar[10 + 4 * i:14 + 4 * i])) for i in range(pairs)]
        for (a, x), (b, y) in zip(points, points[1:]):
            if a <= value <= b:
                return x if a == b else x + (y - x) * (value - a) / (b - a)
        return value


def packed_points(data, at):
    first = data[at]
    at += 1
    if first == 0:
        return None, at
    count = first
    if first & 0x80:
        count = ((first & 0x7F) << 8) | data[at]
        at += 1
    points, value = [], 0
    while len(points) < count:
        control = data[at]
        at += 1
        for _ in range((control & 0x7F) + 1):
            if control & 0x80:
                value += struct.unpack(">H", data[at:at + 2])[0]
                at += 2
            else:
                value += data[at]
                at += 1
            points.append(value)
    return points, at


def packed_deltas(data, at, count):
    deltas = []
    while len(deltas) < count:
        control = data[at]
        at += 1
        run = (control & 0x3F) + 1
        if control & 0xC0 == 0x80:
            deltas += [0] * run
        elif control & 0xC0 == 0x40:
            deltas += struct.unpack(">%dh" % run, data[at:at + 2 * run])
            at += 2 * run
        elif control & 0xC0 == 0:
            deltas += struct.unpack(">%db" % run, data[at:at + run])
            at += run
        else:
            raise SystemExit("32-bit deltas are not expected in this font")
    return deltas, at


def fill_untouched(original, deltas, touched, ends):
    """Points a tuple does not name follow their named neighbours on the same contour."""
    start = 0
    for end in ends:
        named = [i for i in range(start, end + 1) if touched[i]]
        if named:
            for i in range(start, end + 1):
                if touched[i]:
                    continue
                after = next((n for n in named if n > i), named[0])
                before = next((n for n in reversed(named) if n < i), named[-1])
                for axis in (0, 1):
                    a, b = original[before][axis], original[after][axis]
                    da, db = deltas[before][axis], deltas[after][axis]
                    c = original[i][axis]
                    if a == b:
                        value = da if da == db else 0
                    else:
                        if a > b:
                            a, b, da, db = b, a, db, da
                        value = da if c <= a else db if c >= b else da + (c - a) / (b - a) * (db - da)
                    deltas[i][axis] = value
        start = end + 1


def moved_points(source, index, position, original, ends):
    """`original` (with the four phantom points at the end) at this weight."""
    gvar = source.tables["gvar"]
    begin, stop = source.gvar_offsets[index], source.gvar_offsets[index + 1]
    result = [[float(x), float(y)] for x, y in original]
    if stop <= begin:
        return result
    data = gvar[begin:stop]
    header, data_at = struct.unpack(">HH", data[:4])
    at = 4
    tuples = []
    for _ in range(header & 0x0FFF):
        size, index_and_flags = struct.unpack(">HH", data[at:at + 4])
        at += 4
        if index_and_flags & 0x8000:
            peak = struct.unpack(">h", data[at:at + 2])[0] / 16384
            at += 2
        else:
            peak = source.shared[index_and_flags & 0x0FFF]
        low, high = min(peak, 0), max(peak, 0)
        if index_and_flags & 0x4000:
            low, high = (v / 16384 for v in struct.unpack(">hh", data[at:at + 4]))
            at += 4
        tuples.append((size, index_and_flags, peak, low, high))
    serial = data_at
    shared_points = None
    if header & 0x8000:
        shared_points, serial = packed_points(data, serial)
    total = len(original)
    for size, index_and_flags, peak, low, high in tuples:
        following = serial + size
        if peak == 0 or position == peak:
            scalar = 1.0
        elif position <= low or position >= high:
            scalar = 0.0
        elif position < peak:
            scalar = (position - low) / (peak - low)
        else:
            scalar = (high - position) / (high - peak)
        if scalar:
            where, points = serial, shared_points
            if index_and_flags & 0x2000:
                points, where = packed_points(data, where)
            chosen = range(total) if points is None else points
            xs, where = packed_deltas(data, where, len(chosen))
            ys, where = packed_deltas(data, where, len(chosen))
            deltas = [[0.0, 0.0] for _ in range(total)]
            touched = [False] * total
            for point, dx, dy in zip(chosen, xs, ys):
                if point < total:
                    deltas[point] = [float(dx), float(dy)]
                    touched[point] = True
            if points is not None:
                fill_untouched(original, deltas, touched, ends)
            for i in range(total):
                result[i][0] += deltas[i][0] * scalar
                result[i][1] += deltas[i][1] * scalar
        serial = following
    return result


def parse_simple(data, contours):
    ends = list(struct.unpack(">%dH" % contours, data[10:10 + 2 * contours]))
    at = 10 + 2 * contours
    at += 2 + struct.unpack(">H", data[at:at + 2])[0]
    total = ends[-1] + 1 if ends else 0
    flags = []
    while len(flags) < total:
        flag = data[at]
        at += 1
        flags.append(flag)
        if flag & 0x08:
            flags += [flag] * data[at]
            at += 1
    values = []
    for short, same in ((0x02, 0x10), (0x04, 0x20)):
        axis, value = [], 0
        for flag in flags:
            if flag & short:
                value += data[at] if flag & same else -data[at]
                at += 1
            elif not flag & same:
                value += struct.unpack(">h", data[at:at + 2])[0]
                at += 2
            axis.append(value)
        values.append(axis)
    return ends, flags, list(zip(*values))


def pack_simple(ends, flags, points):
    if not ends:
        return b""
    xs = [p[0] for p in points]
    ys = [p[1] for p in points]
    packed_flags, packed = [], [bytearray(), bytearray()]
    last = [0, 0]
    for i, point in enumerate(points):
        flag = flags[i] & 0x41  # on the curve, and contours that overlap
        for axis, (short, same) in enumerate(((0x02, 0x10), (0x04, 0x20))):
            step = point[axis] - last[axis]
            last[axis] = point[axis]
            if step == 0:
                flag |= same
            elif -255 <= step <= 255:
                flag |= short | (same if step > 0 else 0)
                packed[axis].append(abs(step))
            else:
                packed[axis] += struct.pack(">h", step)
        packed_flags.append(flag)
    out = bytearray()
    i = 0
    while i < len(packed_flags):
        run = 1
        while i + run < len(packed_flags) and packed_flags[i + run] == packed_flags[i] and run < 256:
            run += 1
        if run > 1:
            out += bytes((packed_flags[i] | 0x08, run - 1))
        else:
            out.append(packed_flags[i])
        i += run
    head = struct.pack(">hhhhh", len(ends), min(xs), min(ys), max(xs), max(ys))
    head += struct.pack(">%dH" % len(ends), *ends) + struct.pack(">H", 0)
    return head + bytes(out) + bytes(packed[0]) + bytes(packed[1])


def parse_composite(data):
    parts, at = [], 10
    while True:
        flags, glyph = struct.unpack(">HH", data[at:at + 4])
        at += 4
        if flags & 0x0001:
            a, b = struct.unpack(">hh" if flags & 0x0002 else ">HH", data[at:at + 4])
            at += 4
        else:
            a, b = struct.unpack(">bb" if flags & 0x0002 else ">BB", data[at:at + 2])
            at += 2
        size = 2 if flags & 0x0008 else 4 if flags & 0x0040 else 8 if flags & 0x0080 else 0
        transform = data[at:at + size]
        at += size
        parts.append([flags, glyph, a, b, transform])
        if not flags & 0x0020:
            return parts


def instance(source, codes, cmap, weight):
    position = source.axis(weight)
    # Glyph 0 first, then in character order, then whatever composites pull in.
    order = [0]
    seen = {0}
    for code in codes:
        glyph = cmap.get(code)
        if glyph is not None and glyph not in seen:
            seen.add(glyph)
            order.append(glyph)
    i = 0
    while i < len(order):
        data = source.glyph(order[i])
        if data and struct.unpack(">h", data[:2])[0] < 0:
            for part in parse_composite(data):
                if part[1] not in seen:
                    seen.add(part[1])
                    order.append(part[1])
        i += 1
    renumber = {old: new for new, old in enumerate(order)}

    glyphs, metrics, outlines = [], [], {}
    for old in order:
        data = source.glyph(old)
        advance, bearing = source.hmtx[old]
        contours = struct.unpack(">h", data[:2])[0] if data else 0
        x_min = struct.unpack(">h", data[2:4])[0] if data else 0
        origin = x_min - bearing
        phantom = [(origin, 0), (origin + advance, 0), (0, 0), (0, 0)]
        if contours >= 0:
            ends, flags, points = parse_simple(data, contours) if data else ([], [], [])
            moved = moved_points(source, old, position, list(points) + phantom, ends)
            new_points = [(round(x), round(y)) for x, y in moved[:len(points)]]
            packed = pack_simple(ends, flags, new_points)
            outlines[renumber[old]] = ("simple", len(new_points), len(ends), new_points)
        else:
            parts = parse_composite(data)
            offsets = [(part[2], part[3]) for part in parts]
            moved = moved_points(source, old, position, offsets + phantom, [])
            body = bytearray()
            for n, (flags, glyph, a, b, transform) in enumerate(parts):
                if flags & 0x0002:
                    a, b = round(moved[n][0]), round(moved[n][1])
                flags = (flags | 0x0001) & ~0x0100
                body += struct.pack(">HH", flags, renumber[glyph])
                body += struct.pack(">hh" if flags & 0x0002 else ">HH", a, b) + transform
                parts[n] = [flags, renumber[glyph], a, b, transform]
            packed = bytes(body)
            outlines[renumber[old]] = ("composite", parts)
        left = moved[-4][0]
        glyphs.append(packed)
        metrics.append([max(0, round(moved[-3][0] - left)), round(left)])

    # Composite boxes come from the parts they place.
    def box_points(n):
        kind = outlines[n]
        if kind[0] == "simple":
            return kind[3]
        found = []
        for flags, glyph, a, b, transform in kind[1]:
            sx = sy = 1.0
            s01 = s10 = 0.0
            if len(transform) == 2:
                sx = sy = struct.unpack(">h", transform)[0] / 16384
            elif len(transform) == 4:
                sx, sy = (v / 16384 for v in struct.unpack(">hh", transform))
            elif len(transform) == 8:
                sx, s01, s10, sy = (v / 16384 for v in struct.unpack(">hhhh", transform))
            dx, dy = (a, b) if flags & 0x0002 else (0, 0)
            found += [(round(sx * x + s10 * y + dx), round(s01 * x + sy * y + dy)) for x, y in box_points(glyph)]
        return found

    boxes = []
    for n in range(len(glyphs)):
        points = box_points(n)
        box = (min(p[0] for p in points), min(p[1] for p in points), max(p[0] for p in points), max(p[1] for p in points)) if points else None
        boxes.append(box)
        if outlines[n][0] == "composite":
            glyphs[n] = struct.pack(">hhhhh", -1, *(box or (0, 0, 0, 0))) + glyphs[n]
        origin = metrics[n][1]
        metrics[n][1] = (box[0] if box else 0) - origin

    new_cmap = {code: renumber[cmap[code]] for code in codes if code in cmap}
    return glyphs, metrics, boxes, outlines, new_cmap


def cmap_table(mapping):
    segments = []
    for code in sorted(mapping):
        glyph = mapping[code]
        if segments and code == segments[-1][1] + 1 and glyph == segments[-1][2] + (code - segments[-1][0]):
            segments[-1][1] = code
        else:
            segments.append([code, code, glyph])
    segments.append([0xFFFF, 0xFFFF, 0])
    n = len(segments)
    search = 2 * (1 << (n.bit_length() - 1))
    body = struct.pack(">HHHH", 2 * n, search, n.bit_length() - 1, 2 * n - search)
    body += struct.pack(">%dH" % n, *(s[1] for s in segments)) + struct.pack(">H", 0)
    body += struct.pack(">%dH" % n, *(s[0] for s in segments))
    body += struct.pack(">%dH" % n, *(1 if s[0] == 0xFFFF else (s[2] - s[0]) & 0xFFFF for s in segments))
    body += struct.pack(">%dH" % n, *([0] * n))
    sub = struct.pack(">HHH", 4, 6 + len(body), 0) + body
    return struct.pack(">HHHHI", 0, 1, 3, 1, 12) + sub


def name_table(source, style):
    old = source.tables["name"]
    _, count, strings = struct.unpack(">HHH", old[:6])
    kept = {}
    for i in range(count):
        platform, _, language, number, length, offset = struct.unpack(">6H", old[6 + 12 * i:18 + 12 * i])
        if platform == 3 and language == 0x409 and number in (0, 5, 13, 14):
            kept[number] = old[strings + offset:strings + offset + length].decode("utf-16-be")
    kept.update({1: "Pinkie Song", 2: style, 3: "PinkieSong-" + style, 4: "Pinkie Song " + style, 6: "PinkieSong-" + style})
    records, pool = b"", b""
    for number in sorted(kept):
        text = kept[number].encode("utf-16-be")
        records += struct.pack(">6H", 3, 1, 0x409, number, len(text), len(pool))
        pool += text
    return struct.pack(">HHH", 0, len(kept), 6 + len(records)) + records + pool


def checksum(data):
    data += b"\0" * (-len(data) % 4)
    return sum(struct.unpack(">%dI" % (len(data) // 4), data)) & 0xFFFFFFFF


def write_font(path, tables):
    tags = sorted(tables)
    n = len(tags)
    power = 1 << (n.bit_length() - 1)
    header = struct.pack(">IHHHH", 0x00010000, n, power * 16, n.bit_length() - 1, n * 16 - power * 16)
    offset = 12 + 16 * n
    directory, body = b"", b""
    for tag in tags:
        data = tables[tag]
        directory += struct.pack(">4sIII", tag.encode("latin1"), checksum(data), offset, len(data))
        padded = data + b"\0" * (-len(data) % 4)
        body += padded
        offset += len(padded)
    font = bytearray(header + directory + body)
    head_at = 12 + 16 * n + sum(len(tables[t]) + (-len(tables[t]) % 4) for t in tags[:tags.index("head")])
    struct.pack_into(">I", font, head_at + 8, (0xB1B0AFBA - checksum(bytes(font))) & 0xFFFFFFFF)
    with open(path, "wb") as handle:
        handle.write(bytes(font))


def build(source, codes, cmap, weight, style, path):
    glyphs, metrics, boxes, outlines, new_cmap = instance(source, codes, cmap, weight)
    count = len(glyphs)
    loca, glyf = [0], bytearray()
    for data in glyphs:
        glyf += data + b"\0" * (len(data) % 2)
        loca.append(len(glyf))
    real = [b for b in boxes if b]
    head = bytearray(source.tables["head"])
    struct.pack_into(">I", head, 8, 0)
    struct.pack_into(">hhhh", head, 36, min(b[0] for b in real), min(b[1] for b in real), max(b[2] for b in real), max(b[3] for b in real))
    struct.pack_into(">H", head, 44, 0x0001 if weight >= 600 else 0)
    struct.pack_into(">h", head, 50, 1)
    hhea = bytearray(source.tables["hhea"])
    struct.pack_into(">H", hhea, 10, max(m[0] for m in metrics))
    struct.pack_into(">hhh", hhea, 12,
                     min(m[1] for m, b in zip(metrics, boxes) if b),
                     min(m[0] - m[1] - (b[2] - b[0]) for m, b in zip(metrics, boxes) if b),
                     max(m[1] + b[2] - b[0] for m, b in zip(metrics, boxes) if b))
    struct.pack_into(">H", hhea, 34, count)
    simple = [o for o in outlines.values() if o[0] == "simple"]
    composite = [o for o in outlines.values() if o[0] == "composite"]

    def totals(n):
        kind = outlines[n]
        if kind[0] == "simple":
            return kind[1], kind[2], 0
        parts = [totals(p[1]) for p in kind[1]]
        return sum(p[0] for p in parts), sum(p[1] for p in parts), 1 + max(p[2] for p in parts)

    deep = [totals(n) for n, o in outlines.items() if o[0] == "composite"]
    maxp = struct.pack(">IH13H", 0x00010000, count,
                       max(o[1] for o in simple), max(o[2] for o in simple),
                       max((d[0] for d in deep), default=0), max((d[1] for d in deep), default=0),
                       1, 0, 0, 0, 0, 0, 0,
                       max((len(o[1]) for o in composite), default=0), max((d[2] for d in deep), default=0))
    os2 = bytearray(source.tables["OS/2"])
    struct.pack_into(">H", os2, 4, weight)
    selection = struct.unpack(">H", os2[62:64])[0] & ~0x61
    struct.pack_into(">H", os2, 62, selection | (0x20 if weight >= 600 else 0x40))
    post = struct.pack(">I", 0x00030000) + source.tables["post"][4:32]
    write_font(path, {
        "OS/2": bytes(os2), "cmap": cmap_table(new_cmap), "glyf": bytes(glyf), "head": bytes(head), "hhea": bytes(hhea),
        "hmtx": b"".join(struct.pack(">Hh", *m) for m in metrics), "loca": struct.pack(">%dI" % len(loca), *loca),
        "maxp": maxp, "name": name_table(source, style), "post": post,
    })
    print("%s  %d glyphs  %d characters  %d bytes" % (os.path.basename(path), count, len(new_cmap), os.path.getsize(path)))


if __name__ == "__main__":
    origin, target = sys.argv[1], sys.argv[2]
    here = os.path.dirname(os.path.abspath(__file__))
    source = Source(origin)
    cmap = read_cmap(source.tables["cmap"])
    codes = wanted_characters(os.path.join(here, "..", "Sources"))
    for weight, style in ((400, "Regular"), (700, "Bold")):
        build(source, codes, cmap, weight, style, os.path.join(target, "PinkieSong-%s.ttf" % style))
