#!/usr/bin/env python3
"""Generate Pulse app icons (192/512 PNG + apple-touch) with pure stdlib.

Draws a violet->cyan gradient with a white speech bubble and three dots,
then encodes PNG by hand (zlib + struct). No Pillow required.
Run: python3 scripts/generate-icons.py
"""
import os, struct, zlib

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "public", "icons")


def chunk(kind, data):
    return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xffffffff)


def write_png(path, size):
    rows = []
    for y in range(size):
        row = bytearray()
        row.append(0)  # filter: none
        v = y / size
        for x in range(size):
            u = x / size
            # diagonal gradient violet -> indigo -> cyan
            t = (u + v) / 2.0
            if t < 0.5:
                r = int(109 + (79 - 109) * (t * 2)); g = int(40 + (70 - 40) * (t * 2)); b = int(217 + (229 - 217) * (t * 2))
            else:
                k = (t - 0.5) * 2
                r = int(79 + (6 - 79) * k); g = int(70 + (182 - 70) * k); b = int(229 + (212 - 229) * k)
            # speech bubble: rounded rect (0.22..0.78, 0.24..0.62) + tail triangle
            in_bubble = False
            if 0.22 <= u <= 0.78 and 0.24 <= v <= 0.64:
                in_bubble = True
            # rounded corners (approx by trimming extreme corners)
            corners = [((u - 0.30) ** 2 + (v - 0.32) ** 2 < 0.08 ** 2, u < 0.30 and v < 0.32),
                       ((u - 0.70) ** 2 + (v - 0.32) ** 2 < 0.08 ** 2, u > 0.70 and v < 0.32),
                       ((u - 0.30) ** 2 + (v - 0.56) ** 2 < 0.08 ** 2, u < 0.30 and v > 0.56),
                       ((u - 0.70) ** 2 + (v - 0.56) ** 2 < 0.08 ** 2, u > 0.70 and v > 0.56)]
            if any(is_corner and not near for near, is_corner in corners):
                in_bubble = False
            # tail
            if 0.30 <= u <= 0.44 and 0.64 <= v <= 0.64 + (0.44 - u) * 0.9:
                in_bubble = True
            if in_bubble:
                r, g, b = 255, 255, 255
                # three dots in accent violet
                for cx in (0.38, 0.50, 0.62):
                    if (u - cx) ** 2 + (v - 0.44) ** 2 < 0.045 ** 2:
                        r, g, b = 109, 40, 217
            row += bytes((r, g, b))
        rows.append(bytes(row))
    raw = b"".join(rows)
    png = (b"\x89PNG\r\n\x1a\n"
           + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0))
           + chunk(b"IDAT", zlib.compress(raw, 9))
           + chunk(b"IEND", b""))
    with open(path, "wb") as f:
        f.write(png)
    print("wrote", path)


if __name__ == "__main__":
    os.makedirs(OUT, exist_ok=True)
    write_png(os.path.join(OUT, "icon-512.png"), 512)
    write_png(os.path.join(OUT, "icon-192.png"), 192)
    write_png(os.path.join(OUT, "apple-touch-icon.png"), 180)
    write_png(os.path.join(OUT, "icon-512-maskable.png"), 512)
