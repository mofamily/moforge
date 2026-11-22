"""
墨坊品牌图标生成（零第三方依赖，纯标准库）。

依据 docs/brand/品牌视觉规范.md §2/§3/§5：
- 应用图标 icon.ico：朱砂渐变圆角底 + 宣纸墨滴 + 方印孔（evenodd 镂空露底色）
- 托盘 tray-day.png / tray-night.png：透明底线条版，日间浓墨+印朱、夜间鎏金单色

为什么不用 SVG 直接当 ico：Electron / electron-builder 的 win.icon 只认 .ico，
托盘 nativeImage 也只认位图；本机没有 cairosvg/PIL/sharp，故用纯 Python 光栅化 + PNG 编码。

用法：python scripts/build-brand-icons.py
"""
import math
import os
import struct
import zlib

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "packages", "desktop-electron", "resources")

# 品牌色板（规范 §3）
GRAD_TOP = (0xAB, 0x4A, 0x2C)
GRAD_BOTTOM = (0x8C, 0x36, 0x20)
PAPER = (0xF6, 0xEF, 0xE4)
INK = (0x26, 0x24, 0x1F)
CINNABAR = (0xB0, 0x3A, 0x2A)
GOLD = (0xE8, 0xA3, 0x3D)

# 规范 §2 墨滴路径（viewBox 96），拆成 4 段三次贝塞尔
BEZIERS = [
    ((48, 18), (42, 32), (24, 46), (24, 63)),
    ((24, 63), (24, 77), (34, 86), (48, 86)),
    ((48, 86), (62, 86), (72, 77), (72, 63)),
    ((72, 63), (72, 46), (54, 32), (48, 18)),
]
HOLE = (40, 57, 56, 72)  # 方印孔


def bezier(p0, p1, p2, p3, n=64):
    pts = []
    for i in range(n + 1):
        t = i / n
        u = 1 - t
        x = u**3 * p0[0] + 3 * u**2 * t * p1[0] + 3 * u * t**2 * p2[0] + t**3 * p3[0]
        y = u**3 * p0[1] + 3 * u**2 * t * p1[1] + 3 * u * t**2 * p2[1] + t**3 * p3[1]
        pts.append((x, y))
    return pts


DROP_POLY = []
for seg in BEZIERS:
    DROP_POLY.extend(bezier(*seg))


def in_poly(x, y, poly):
    inside = False
    j = len(poly) - 1
    for i in range(len(poly)):
        xi, yi = poly[i]
        xj, yj = poly[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            inside = not inside
        j = i
    return inside


def in_round_rect(x, y, size, radius_ratio=21.6 / 96):
    r = size * radius_ratio
    cx = min(max(x, r), size - r)
    cy = min(max(y, r), size - r)
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r


def in_hole(x, y, scale):
    x0, y0, x1, y1 = HOLE
    return x0 * scale <= x <= x1 * scale and y0 * scale <= y <= y1 * scale


def render(size, tray=False, night=False):
    """返回 RGBA 行列表；2x2 超采样做简单抗锯齿。"""
    scale = size / 96.0
    rows = []
    ss = 2
    for py in range(size):
        row = bytearray()
        for px in range(size):
            acc = [0, 0, 0, 0]
            for sy in range(ss):
                for sx in range(ss):
                    x = (px + (sx + 0.5) / ss) / scale
                    y = (py + (sy + 0.5) / ss) / scale
                    if tray:
                        # 透明底：只画墨滴，方孔保持透明
                        if in_poly(x, y, DROP_POLY) and not in_hole(x, y, 1):
                            rgb = GOLD if night else INK
                            a = 255
                        elif not night and in_hole(x, y, 1):
                            rgb, a = CINNABAR, 255  # 日间允许印朱点睛
                        else:
                            rgb, a = (0, 0, 0), 0
                    else:
                        t = min(1.0, y / 96.0)
                        base = tuple(round(GRAD_TOP[i] * (1 - t) + GRAD_BOTTOM[i] * t) for i in range(3))
                        if not in_round_rect(x * scale, y * scale, size):
                            rgb, a = (0, 0, 0), 0
                        elif in_poly(x, y, DROP_POLY) and not in_hole(x, y, 1):
                            rgb, a = PAPER, 255
                        else:
                            rgb, a = base, 255
                    acc[0] += rgb[0] * a
                    acc[1] += rgb[1] * a
                    acc[2] += rgb[2] * a
                    acc[3] += a
            # PNG 存非预乘 RGBA：颜色按 alpha 加权还原，alpha 取平均
            a_sum = acc[3]
            rgb = tuple(acc[i] // a_sum for i in range(3)) if a_sum else (0, 0, 0)
            row += bytes((rgb[0], rgb[1], rgb[2], a_sum // (ss * ss)))
        rows.append(bytes(row))
    return rows


def png_bytes(size, tray=False, night=False):
    def chunk(tag, data):
        body = tag + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body) & 0xFFFFFFFF)

    rows = render(size, tray, night)
    raw = b"".join(b"\x00" + r for r in rows)
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(raw, 9))
        + chunk(b"IEND", b"")
    )


def write_png(path, size, tray=False, night=False):
    with open(path, "wb") as f:
        f.write(png_bytes(size, tray, night))


def write_ico(path, sizes=(16, 24, 32, 48, 64, 128, 256)):
    images = [(s, png_bytes(s)) for s in sizes]
    header = struct.pack("<HHH", 0, 1, len(images))
    offset = 6 + 16 * len(images)
    entries, payload = b"", b""
    for s, data in images:
        w = 0 if s >= 256 else s
        entries += struct.pack("<BBBBHHII", w, w, 0, 0, 1, 32, len(data), offset)
        payload += data
        offset += len(data)
    with open(path, "wb") as f:
        f.write(header + entries + payload)


def main():
    os.makedirs(OUT, exist_ok=True)
    write_ico(os.path.join(OUT, "icon.ico"))
    write_png(os.path.join(OUT, "tray-day.png"), 32, tray=True, night=False)
    write_png(os.path.join(OUT, "tray-night.png"), 32, tray=True, night=True)
    for name in ("icon.ico", "tray-day.png", "tray-night.png"):
        p = os.path.join(OUT, name)
        print(f"  {name}: {os.path.getsize(p)} bytes")
    print("完成：resources/ 下应用图标与托盘日/夜图标已生成")


if __name__ == "__main__":
    main()
