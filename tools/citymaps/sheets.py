"""Contact sheets of built city maps, for checking them by eye.

Usage: python sheets.py MAPS_DIR OUT_PREFIX [id ...]
Writes OUT_PREFIX-01.png, -02.png ... (30 maps per sheet; water blue, land cream,
the middle 52% start area outlined).
"""
import base64, json, os, sys

import numpy as np
from PIL import Image, ImageDraw

COLS, ROWS, SCALE, LABEL = 6, 5, 2, 18
WATER, LAND, LINE = (86, 150, 214), (246, 238, 214), (200, 90, 90)


def main():
    src, prefix, ids = sys.argv[1], sys.argv[2], sys.argv[3:]
    index = json.load(open(os.path.join(src, "index.json"), encoding="utf-8"))
    if ids:
        index = [e for e in index if e["id"] in ids]
    per = COLS * ROWS
    tile = 128 * SCALE
    for s in range(0, len(index), per):
        sheet = Image.new("RGB", (COLS * (tile + 6) + 6, ROWS * (tile + LABEL + 6) + 6), (60, 60, 60))
        dr = ImageDraw.Draw(sheet)
        for k, e in enumerate(index[s:s + per]):
            d = json.load(open(os.path.join(src, e["id"] + ".json"), encoding="utf-8"))
            bits = np.unpackbits(np.frombuffer(base64.b64decode(d["water"]), dtype=np.uint8)).reshape(128, 128)
            rgb = np.where(bits[..., None] == 1, np.array(WATER, np.uint8), np.array(LAND, np.uint8)).astype(np.uint8)
            im = Image.fromarray(rgb).resize((tile, tile), Image.NEAREST)
            x = 6 + (k % COLS) * (tile + 6)
            y = 6 + (k // COLS) * (tile + LABEL + 6)
            sheet.paste(im, (x, y))
            a, b = 31 * SCALE, 97 * SCALE
            dr.rectangle([x + a, y + a, x + b - 1, y + b - 1], outline=LINE)
            dr.text((x + 2, y + tile + 3), f"{d['name']} ({e['water']:.2f})", fill=(255, 255, 255))
        sheet.save(f"{prefix}-{s // per + 1:02d}.png")
        print(f"{prefix}-{s // per + 1:02d}.png")


if __name__ == "__main__":
    main()
