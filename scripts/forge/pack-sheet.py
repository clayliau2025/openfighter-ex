#!/usr/bin/env python3
"""
pack-sheet.py — Pure-PIL (zero numpy) BFS chroma-key remover, inner-hole clearer,
multi-pass edge despill, baseline packer (1024x512 RGBA), and #0F172A QA renderer.
"""
import argparse
from collections import deque
import os
from PIL import Image, ImageDraw


def detect_key_color(img):
    px = img.load()
    w, h = img.size
    samples = [
        px[0, 0], px[w - 1, 0], px[0, h - 1], px[w - 1, h - 1],
        px[w // 2, 0], px[w // 2, h - 1],
    ]
    g_score = sum(1 for r, g, b, _ in samples if g > max(r, b) + 40 and g >= 120)
    m_score = sum(1 for r, g, b, _ in samples if min(r, b) > g + 40 and r >= 120 and b >= 120)
    return "green" if g_score >= m_score else "magenta"


def is_bg_pixel(r, g, b, key_mode, tol):
    if key_mode == "green":
        return g >= 110 and g - max(r, b) >= tol
    return r >= 110 and b >= 110 and min(r, b) - g >= tol


def flood_remove_bg(cell, key_mode, tol=48):
    rgba = cell.convert("RGBA")
    w, h = rgba.size
    px = rgba.load()
    visited = [[False] * w for _ in range(h)]
    q = deque()

    def try_seed(x, y):
        if visited[y][x]:
            return
        r, g, b, a = px[x, y]
        if a <= 8 or is_bg_pixel(r, g, b, key_mode, tol):
            visited[y][x] = True
            q.append((x, y))

    for x in range(w):
        try_seed(x, 0)
        try_seed(x, h - 1)
    for y in range(h):
        try_seed(0, y)
        try_seed(w - 1, y)

    while q:
        x, y = q.popleft()
        px[x, y] = (0, 0, 0, 0)
        for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)):
            if 0 <= nx < w and 0 <= ny < h and not visited[ny][nx]:
                r, g, b, a = px[nx, ny]
                if a <= 8 or is_bg_pixel(r, g, b, key_mode, tol):
                    visited[ny][nx] = True
                    q.append((nx, ny))

    # Clear trapped interior chroma-key holes (strict threshold)
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if a > 0 and is_bg_pixel(r, g, b, key_mode, tol + 28):
                px[x, y] = (0, 0, 0, 0)

    # Multi-pass edge despill
    for _ in range(2):
        updates = []
        for y in range(h):
            for x in range(w):
                r, g, b, a = px[x, y]
                if a == 0:
                    continue
                near_trans = False
                for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)):
                    if 0 <= nx < w and 0 <= ny < h and px[nx, ny][3] == 0:
                        near_trans = True
                        break
                if not near_trans:
                    continue
                if key_mode == "green" and g > max(r, b):
                    avg = max(r, b)
                    updates.append((x, y, (r, min(g, avg), b, a)))
                elif key_mode == "magenta" and min(r, b) > g:
                    updates.append((x, y, (min(r, g + 8), g, min(b, g + 8), a)))
        for x, y, col in updates:
            px[x, y] = col

    # Final strict spill sweep on interior opaque pixels touching fringe
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if a == 0:
                continue
            if key_mode == "green" and g >= 120 and g - max(r, b) >= 45:
                px[x, y] = (r, max(r, b), b, a)
            elif key_mode == "magenta" and r >= 120 and b >= 120 and min(r, b) - g >= 45:
                px[x, y] = (g, g, g, a)

    return rgba


def trim_bbox(img):
    px = img.load()
    w, h = img.size
    min_x, min_y = w, h
    max_x, max_y = -1, -1
    for y in range(h):
        for x in range(w):
            if px[x, y][3] > 20:
                if x < min_x: min_x = x
                if y < min_y: min_y = y
                if x > max_x: max_x = x
                if y > max_y: max_y = y
    if max_x < min_x or max_y < min_y:
        return None
    return (min_x, min_y, max_x + 1, max_y + 1)


def main():
    parser = argparse.ArgumentParser(description="Chroma-key & pack 4x2 1024x512 RGBA sprite/VFX sheet")
    parser.add_argument("--input", required=True)
    parser.add_argument("--output", required=True)
    parser.add_argument("--qa", default=None)
    parser.add_argument("--cols", type=int, default=4)
    parser.add_argument("--rows", type=int, default=2)
    parser.add_argument("--key", choices=["auto", "green", "magenta"], default="auto")
    parser.add_argument("--max-size", type=int, default=204)
    parser.add_argument("--foot-y", type=int, default=230)
    parser.add_argument("--mode", choices=["fighter", "vfx"], default="fighter")
    args = parser.parse_args()

    src = Image.open(args.input).convert("RGBA")
    key_mode = detect_key_color(src) if args.key == "auto" else args.key
    src_w, src_h = src.size
    src_cw = src_w // args.cols
    src_ch = src_h // args.rows

    out_cw = 256
    out_ch = 256
    out_sheet = Image.new("RGBA", (out_cw * args.cols, out_ch * args.rows), (0, 0, 0, 0))

    max_h = min(args.max_size, args.foot_y - 24)
    max_w = min(args.max_size, out_cw - 24)

    cells = []
    for row in range(args.rows):
        for col in range(args.cols):
            box = (col * src_cw, row * src_ch, (col + 1) * src_cw, (row + 1) * src_ch)
            cell = flood_remove_bg(src.crop(box), key_mode)
            bb = trim_bbox(cell)
            if bb:
                cells.append((row, col, cell.crop(bb)))

    def fit(size):
        cw, ch = size
        cap = 1.0 if args.mode == "vfx" and cw <= max_w and ch <= max_h else 10.0
        return min(max_w / max(1, cw), max_h / max(1, ch), cap)

    # A fighter keeps one scale for the whole sheet; fitting each cell on its own would make a
    # crouch as tall as standing and shrink the body whenever an arm or leg reaches out.
    sheet_scale = min((fit(c.size) for _, _, c in cells), default=1.0) if args.mode == "fighter" else None

    for row, col, cropped in cells:
        cw, ch = cropped.size
        scale = sheet_scale if sheet_scale is not None else fit(cropped.size)
        nw = max(1, int(round(cw * scale)))
        nh = max(1, int(round(ch * scale)))
        if scale < 1:
            # Average when shrinking (nearest would drop outline pixels), on premultiplied colour so
            # no key colour bleeds in; fighters then get their hard pixel edge back.
            resized = cropped.convert("RGBa").resize((nw, nh), Image.BOX).convert("RGBA")
            if args.mode == "fighter":
                resized.putalpha(resized.getchannel("A").point(lambda a: 255 if a >= 128 else 0))
        else:
            resized = cropped.resize((nw, nh), Image.NEAREST)

        dx = (out_cw - nw) // 2
        if args.mode == "fighter":
            dy = max(24, args.foot_y - nh)
        else:
            dy = (out_ch - nh) // 2
        out_sheet.paste(resized, (col * out_cw + dx, row * out_ch + dy), resized)

    os.makedirs(os.path.dirname(os.path.abspath(args.output)), exist_ok=True)
    out_sheet.save(args.output, "PNG")
    print(f"Packed ({key_mode} key, {args.mode}): {args.output}")

    if args.qa:
        qa = Image.new("RGBA", out_sheet.size, (15, 23, 42, 255))
        qa.alpha_composite(out_sheet)
        draw = ImageDraw.Draw(qa)
        for row in range(args.rows):
            for col in range(args.cols):
                ox = col * out_cw
                oy = row * out_ch
                # Red 10px inset safety box
                draw.rectangle([ox + 10, oy + 10, ox + out_cw - 11, oy + out_ch - 11], outline=(239, 68, 68, 220), width=1)
                # Green foot baseline
                draw.line([ox + 10, oy + args.foot_y, ox + out_cw - 11, oy + args.foot_y], fill=(34, 197, 94, 230), width=1)
                # Cell index badge
                draw.text((ox + 14, oy + 14), f"#{row * args.cols + col}", fill=(250, 204, 21, 255))
        os.makedirs(os.path.dirname(os.path.abspath(args.qa)), exist_ok=True)
        qa.convert("RGB").save(args.qa, "PNG")
        print(f"QA sheet saved: {args.qa}")


if __name__ == "__main__":
    main()
