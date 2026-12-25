#!/usr/bin/env python3
"""
placeholder-art.py - Draws temporary pixel art so a scaffolded fighter / stage / assist is playable at once.

Every PNG carries the text chunk `ofex:placeholder=1`; validate:assets reports it until final art replaces it.
Cells are drawn on a 64x64 grid and enlarged 4x (nearest) to the standard 256x256 cell, feet on y=230.
"""
import argparse
import math
import os
from PIL import Image, ImageColor, ImageDraw, ImageOps
from PIL.PngImagePlugin import PngInfo

G = 64
SCALE = 4
FOOT = 57
FOOT_ROW = 57  # grid row that lands on y=230 after enlarging
MARGIN = 3
OUTLINE = (26, 22, 37, 255)
SKIN = (240, 190, 150, 255)
SKIN_D = (206, 146, 110, 255)
HAIR = (62, 44, 52, 255)
PANTS = (51, 65, 85, 255)
PANTS_D = (36, 46, 64, 255)
SHOE = (241, 245, 249, 255)


def shade(rgb, f):
    return tuple(max(0, min(255, int(c * f))) for c in rgb[:3]) + (255,)


def save(img, path):
    info = PngInfo()
    info.add_text("ofex:placeholder", "1")
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    img.save(path, "PNG", pnginfo=info)
    print(f"Placeholder art: {path}")


def add_outline(cell):
    out = Image.new("RGBA", cell.size, (0, 0, 0, 0))
    solid = Image.new("RGBA", cell.size, OUTLINE)
    alpha = cell.getchannel("A")
    for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
        shifted = Image.new("L", cell.size, 0)
        shifted.paste(alpha, (dx, dy))
        out.paste(solid, (0, 0), shifted)
    out.alpha_composite(cell)
    return out


def settle(cell, grounded=True):
    """Puts the soles on the shared foot line and keeps the drawing inside the 10px safety margin."""
    x0, y0, x1, y1 = cell.getbbox()
    dy = FOOT_ROW + 1 - y1 if grounded or y1 > FOOT_ROW + 1 else 0
    dy = max(dy, MARGIN - y0)
    dx = MARGIN - x0 if x0 < MARGIN else min(0, G - MARGIN - x1)
    out = Image.new("RGBA", cell.size, (0, 0, 0, 0))
    out.paste(cell, (dx, dy))
    return out


def limb(d, pts, width, color):
    for a, b in zip(pts, pts[1:]):
        d.line([a, b], fill=color, width=width)
    r = width / 2 - 0.5
    for x, y in pts:
        d.ellipse([x - r, y - r, x + r, y + r], fill=color)


# hip, chest, head, back arm (elbow, hand), front arm, back leg (knee, foot), front leg
POSES = {
    "idle_a": ((30, 37), (31, 24), (33, 14), (25, 31), (32, 27), (37, 31), (42, 24), (25, 46), (22, 57), (35, 46), (38, 57)),
    "idle_b": ((30, 38), (31, 25), (33, 15), (25, 32), (32, 28), (37, 32), (42, 25), (25, 47), (22, 57), (35, 47), (38, 57)),
    "walk_a": ((30, 37), (32, 24), (34, 14), (25, 30), (30, 26), (38, 30), (42, 24), (25, 45), (18, 57), (37, 45), (42, 57)),
    "walk_b": ((31, 36), (32, 23), (34, 13), (26, 30), (31, 26), (37, 30), (42, 23), (29, 46), (28, 57), (34, 46), (33, 57)),
    "crouch": ((29, 47), (32, 36), (35, 27), (26, 41), (32, 38), (38, 42), (43, 35), (22, 49), (21, 57), (39, 48), (37, 57)),
    "jump": ((31, 33), (32, 21), (34, 11), (24, 24), (22, 17), (40, 24), (44, 18), (25, 40), (22, 47), (39, 38), (37, 47)),
    "guard": ((28, 38), (28, 25), (29, 15), (33, 28), (38, 18), (35, 30), (40, 21), (23, 47), (19, 57), (34, 46), (36, 57)),
    "hurt": ((31, 38), (26, 26), (21, 17), (20, 33), (17, 40), (31, 33), (36, 39), (28, 47), (24, 57), (37, 46), (40, 57)),
    "punch_w": ((28, 38), (28, 25), (30, 15), (21, 27), (17, 23), (35, 29), (39, 22), (23, 47), (19, 57), (34, 46), (38, 57)),
    "punch_x": ((32, 38), (35, 25), (37, 15), (28, 31), (24, 27), (45, 25), (56, 24), (25, 46), (18, 57), (40, 46), (43, 57)),
    "kick_w": ((29, 37), (28, 24), (30, 14), (22, 29), (20, 22), (35, 28), (38, 21), (28, 47), (27, 57), (38, 35), (35, 44)),
    "kick_x": ((29, 37), (24, 25), (22, 15), (17, 29), (14, 23), (30, 31), (33, 25), (28, 47), (27, 57), (42, 33), (56, 29)),
    "crouch_atk": ((26, 47), (28, 36), (30, 27), (21, 41), (19, 36), (35, 41), (38, 36), (20, 50), (21, 57), (40, 52), (55, 56)),
    "air_atk": ((29, 32), (31, 20), (33, 10), (22, 23), (19, 17), (38, 24), (43, 20), (24, 40), (18, 44), (41, 39), (52, 45)),
    "grab": ((31, 38), (35, 26), (37, 16), (42, 24), (52, 22), (43, 31), (52, 31), (25, 47), (19, 57), (39, 46), (42, 57)),
    "cast_w": ((27, 39), (26, 27), (28, 17), (19, 32), (14, 36), (24, 35), (17, 39), (21, 47), (16, 57), (34, 47), (38, 57)),
    "cast_x": ((32, 39), (36, 27), (38, 17), (44, 26), (53, 25), (45, 31), (54, 30), (25, 47), (17, 57), (41, 47), (45, 57)),
    "upper": ((31, 33), (33, 20), (33, 11), (25, 26), (24, 33), (40, 14), (42, 4), (27, 43), (24, 53), (39, 37), (36, 46)),
    "rush": ((26, 39), (36, 30), (42, 22), (28, 34), (22, 30), (46, 33), (55, 31), (19, 44), (10, 50), (34, 47), (39, 57)),
    "spin": ((31, 38), (31, 25), (32, 15), (20, 24), (10, 26), (42, 24), (52, 22), (29, 47), (28, 57), (38, 45), (46, 50)),
    "charge": ((31, 40), (31, 27), (31, 17), (22, 31), (17, 24), (40, 31), (45, 24), (23, 47), (18, 57), (39, 47), (44, 57)),
    "super_x": ((33, 38), (38, 26), (41, 16), (45, 20), (55, 17), (47, 30), (57, 30), (25, 45), (13, 56), (42, 46), (47, 57)),
    "clamp": ((29, 38), (29, 26), (31, 16), (36, 29), (41, 27), (37, 31), (42, 27), (23, 47), (19, 57), (35, 46), (38, 57)),
    "lift": ((27, 46), (31, 35), (34, 25), (35, 42), (39, 46), (37, 42), (41, 46), (21, 49), (20, 57), (38, 49), (38, 57)),
    "overhead": ((31, 38), (31, 26), (32, 17), (24, 17), (25, 6), (39, 17), (38, 6), (26, 47), (24, 57), (36, 47), (38, 57)),
    "slam": ((25, 39), (34, 32), (41, 26), (39, 41), (44, 49), (42, 41), (48, 49), (20, 48), (16, 57), (33, 47), (35, 57)),
    "win": ((31, 37), (31, 24), (31, 14), (23, 28), (25, 36), (40, 15), (42, 5), (27, 47), (25, 57), (35, 47), (37, 57)),
}

AIRBORNE = {"jump", "air_atk", "upper"}
# Drawn from the "hurt" figure: turned face up, upside down, and folded on the upper back
TURNED = {"flat": -90, "inverted": 180, "crash": -140}

SHEETS = {
    "base": ["idle_a", "idle_b", "walk_a", "walk_b", "crouch", "jump", "guard", "hurt"],
    "attacks": ["punch_w", "punch_x", "kick_w", "kick_x", "crouch_atk", "air_atk", "grab", "down"],
    "specials": ["cast_w", "cast_x", "upper", "rush", "spin", "charge", "super_x", "win"],
    "throws": ["clamp", "lift", "overhead", "slam", "hurt", "flat", "inverted", "crash"],
}


def draw_figure(pose, accent, bulk):
    if pose in TURNED:
        return ImageOps.mirror(draw_figure("hurt", accent, bulk)).rotate(TURNED[pose], Image.NEAREST)
    cell = Image.new("RGBA", (G, G), (0, 0, 0, 0))
    d = ImageDraw.Draw(cell)
    main, dark, light = shade(accent, 0.86), shade(accent, 0.58), shade(accent, 1.15)
    if pose == "down":
        limb(d, [(40, 54), (50, 52), (57, 55)], 5, PANTS)
        limb(d, [(40, 54), (22, 53)], 9 + bulk, main)
        limb(d, [(24, 52), (31, 56), (37, 56)], 3, SKIN)
        d.ellipse([8, 46, 19, 56], fill=SKIN)
        d.pieslice([7, 45, 19, 57], 90, 270, fill=HAIR)
        return add_outline(cell)

    hip, chest, head, be, bh, fe, fh, bk, bf, fk, ff = POSES[pose]
    sh_b, sh_f = (chest[0] - 4, chest[1] - 1), (chest[0] + 4, chest[1] - 1)
    limb(d, [sh_b, be], 5, dark)
    limb(d, [be, bh], 4, SKIN_D)
    limb(d, [hip, bk, bf], 5 + bulk // 2, PANTS_D)
    d.rectangle([bf[0] - 2, bf[1] - 2, bf[0] + 4, bf[1]], fill=shade(SHOE, 0.78))
    limb(d, [(hip[0] + 1, hip[1]), fk, ff], 6 + bulk // 2, PANTS)
    d.rectangle([ff[0] - 2, ff[1] - 2, ff[0] + 5, ff[1]], fill=SHOE)
    w = 5 + bulk
    d.polygon([(chest[0] - w - 1, chest[1] - 3), (chest[0] + w + 1, chest[1] - 3), (hip[0] + w - 1, hip[1] + 1), (hip[0] - w + 1, hip[1] + 1)], fill=main)
    d.polygon([(chest[0] - w - 1, chest[1] - 3), (chest[0] - w + 3, chest[1] - 3), (hip[0] - w + 4, hip[1] + 1), (hip[0] - w + 1, hip[1] + 1)], fill=dark)
    d.line([(chest[0] + 1, chest[1] - 2), (hip[0] + 1, hip[1] - 1)], fill=light, width=1)
    d.rectangle([hip[0] - w + 1, hip[1] - 1, hip[0] + w - 1, hip[1] + 1], fill=OUTLINE)
    d.rectangle([(chest[0] + head[0]) // 2 - 2, head[1] + 3, (chest[0] + head[0]) // 2 + 2, chest[1] - 2], fill=SKIN_D)
    hx, hy = head
    d.ellipse([hx - 6, hy - 7, hx + 6, hy + 6], fill=SKIN)
    d.pieslice([hx - 7, hy - 8, hx + 6, hy + 5], 150, 350, fill=HAIR)
    d.rectangle([hx - 7, hy - 3, hx - 4, hy + 2], fill=HAIR)
    d.rectangle([hx - 6, hy - 3, hx + 6, hy - 2], fill=light)
    d.rectangle([hx + 2, hy, hx + 3, hy + 1], fill=OUTLINE)
    limb(d, [sh_f, fe], 5, light)
    limb(d, [fe, fh], 4, SKIN)
    d.rectangle([fh[0] - 2, fh[1] - 2, fh[0] + 2, fh[1] + 2], fill=light)
    d.rectangle([0, FOOT + 1, G, G], fill=(0, 0, 0, 0))  # rounded ankles must not poke below the soles
    return add_outline(cell)


def draw_vfx(i, accent):
    cell = Image.new("RGBA", (G, G), (0, 0, 0, 0))
    d = ImageDraw.Draw(cell)
    cx = cy = 32
    main, dark, light = shade(accent, 1.0), shade(accent, 0.6), shade(accent, 1.45)
    if i < 4:
        for k in range(5):
            wob = round(3 * math.sin(i * math.pi / 2 + k))
            r = 8 - k * 1.4
            x = cx - 6 - k * 5
            d.ellipse([x - r, cy + wob - r, x + r, cy + wob + r], fill=dark if k > 1 else main)
        d.ellipse([cx - 9, cy - 10, cx + 13, cy + 10], fill=main)
        d.ellipse([cx - 5, cy - 7, cx + 11, cy + 7], fill=light)
        d.ellipse([cx - 1, cy - 4, cx + 8, cy + 4], fill=(255, 255, 255, 255))
        for k in range(4):
            ang = i * 0.8 + k * math.pi / 2
            x, y = cx + 2 + 13 * math.cos(ang), cy + 12 * math.sin(ang)
            d.rectangle([x - 1, y - 1, x + 1, y + 1], fill=light)
    else:
        n = i - 4
        r1, r0 = 11 + n * 5, max(3, 6 + n * 4 - 2)
        pts = []
        for k in range(16):
            ang = k * math.pi / 8 + n * 0.2
            rad = r1 if k % 2 == 0 else r0
            pts.append((cx + rad * math.cos(ang), cy + rad * math.sin(ang)))
        d.polygon(pts, fill=main)
        inner = [(cx + (x - cx) * 0.68, cy + (y - cy) * 0.68) for x, y in pts]
        d.polygon(inner, fill=light)
        if n < 3:
            core = [(cx + (x - cx) * 0.38, cy + (y - cy) * 0.38) for x, y in pts]
            d.polygon(core, fill=(255, 255, 255, 255))
        else:
            d.ellipse([cx - 11, cy - 11, cx + 11, cy + 11], fill=(0, 0, 0, 0))
    return cell


def compose(cells):
    sheet = Image.new("RGBA", (G * SCALE * 4, G * SCALE * 2), (0, 0, 0, 0))
    for i, cell in enumerate(cells):
        sheet.paste(cell.resize((G * SCALE, G * SCALE), Image.NEAREST), ((i % 4) * G * SCALE, (i // 4) * G * SCALE))
    return sheet


def portrait_card(cell, accent, bbox):
    size = 192
    bg = Image.new("RGBA", (size, size))
    d = ImageDraw.Draw(bg)
    for y in range(size):
        t = (y // 8) / (size // 8)
        d.line([(0, y), (size, y)], fill=shade(accent, 0.62 - 0.42 * t))
    for k in range(-size, size, 24):
        d.line([(k, size), (k + size, 0)], fill=shade(accent, 0.5), width=2)
    crop = cell.crop(bbox)
    k = 4
    art = crop.resize((crop.width * k, crop.height * k), Image.NEAREST)
    bg.alpha_composite(art, ((size - art.width) // 2, size - art.height))
    return bg.resize((768, 768), Image.NEAREST)


def fighter(out, accent, archetype):
    bulk = {"grappler": 3, "boss": 2, "rushdown": -1}.get(archetype, 0)
    for name, poses in SHEETS.items():
        save(compose([settle(draw_figure(p, accent, bulk), p not in AIRBORNE) for p in poses]), os.path.join(out, f"{name}.png"))
    save(compose([draw_vfx(i, accent) for i in range(8)]), os.path.join(out, "vfx.png"))
    save(portrait_card(draw_figure("idle_a", accent, bulk), accent, (10, 3, 54, 47)), os.path.join(out, "portrait.png"))


def draw_critter(i, accent):
    cell = Image.new("RGBA", (G, G), (0, 0, 0, 0))
    d = ImageDraw.Draw(cell)
    main, dark, light = shade(accent, 0.9), shade(accent, 0.6), shade(accent, 1.2)
    # enter, tackle x2, pounce x2, rising jump x2, exit (same order as resolveAssistCellIndex)
    dx, dy, lean = [(0, 0, 0), (-3, 1, -2), (6, 0, 5), (-2, -4, 3), (6, -8, 6), (0, 3, 0), (1, -9, 0), (0, 1, 0)][i]
    cx, base = 31 + dx, FOOT + min(0, dy)
    top = base - 34 + max(0, dy)
    d.polygon([(cx - 11 + lean, top + 6), (cx - 9 + lean, top - 5), (cx - 2 + lean, top + 2)], fill=main)
    d.polygon([(cx + 11 + lean, top + 6), (cx + 9 + lean, top - 5), (cx + 2 + lean, top + 2)], fill=main)
    limb(d, [(cx - 11, base - 10), (cx - 18, base - 15), (cx - 20, base - 22)], 4, dark)
    d.ellipse([cx - 13, base - 22, cx + 13, base - 1], fill=main)
    d.ellipse([cx - 7, base - 17, cx + 9, base - 2], fill=light)
    d.ellipse([cx - 13 + lean, top, cx + 13 + lean, top + 20], fill=main)
    d.rectangle([cx + 1 + lean, top + 7, cx + 3 + lean, top + 11], fill=OUTLINE)
    d.rectangle([cx + 8 + lean, top + 7, cx + 10 + lean, top + 11], fill=OUTLINE)
    d.rectangle([cx + 5 + lean, top + 13, cx + 7 + lean, top + 14], fill=dark)
    reach = 14 if i in (2, 4) else 4
    limb(d, [(cx + 8, base - 13), (cx + 12 + reach, base - (24 if i == 6 else 13))], 5, light)
    d.rectangle([cx - 9, base - 2, cx - 3, base], fill=dark)
    d.rectangle([cx + 3, base - 2, cx + 9, base], fill=dark)
    return add_outline(cell)


def assist(out, accent):
    save(compose([settle(draw_critter(i, accent), i not in (3, 4, 6)) for i in range(8)]), os.path.join(out, "sheet.png"))
    save(portrait_card(draw_critter(0, accent), accent, (9, 14, 53, 58)), os.path.join(out, "portrait.png"))


def stage(out, accent):
    w, h = 336, 189
    img = Image.new("RGBA", (w, h))
    d = ImageDraw.Draw(img)
    floor_y = round(h * 244 / 360)
    top, low = (32, 38, 84), (250, 164, 120)
    bands = 14
    for y in range(floor_y):
        t = math.floor(y / floor_y * bands + (0.5 if (y % 2) else 0)) / bands
        d.line([(0, y), (w, y)], fill=tuple(int(a + (b - a) * min(1, t)) for a, b in zip(top, low)) + (255,))
    d.ellipse([222, 42, 256, 76], fill=(255, 226, 170, 255))
    seed = 7
    for layer, (col, lo, hi) in enumerate([((104, 78, 122), 30, 66), ((66, 54, 98), 18, 46)]):
        x = -6
        while x < w:
            seed = (seed * 1103515245 + 12345) & 0x7FFFFFFF
            bw = 18 + seed % 20
            bh = lo + (seed >> 8) % (hi - lo)
            d.rectangle([x, floor_y - 12 - bh, x + bw, floor_y], fill=col + (255,))
            for wy in range(floor_y - 8 - bh, floor_y - 16, 6):
                for wx in range(x + 3, x + bw - 3, 5):
                    seed = (seed * 1103515245 + 12345) & 0x7FFFFFFF
                    if (seed >> 16) % 5 < 2:
                        d.rectangle([wx, wy, wx + 1, wy + 2], fill=(255, 214, 140, 255))
            x += bw + 2 + layer * 3
    wall = (84, 74, 98, 255)
    d.rectangle([0, floor_y - 13, w, floor_y], fill=wall)
    d.rectangle([0, floor_y - 15, w, floor_y - 13], fill=(132, 118, 146, 255))
    for x in range(0, w, 14):
        d.line([(x, floor_y - 12), (x, floor_y - 1)], fill=(68, 60, 82, 255))
    for x in (40, 168, 296):
        d.rectangle([x, floor_y - 52, x + 2, floor_y - 13], fill=(44, 40, 60, 255))
        d.rectangle([x - 4, floor_y - 56, x + 6, floor_y - 51], fill=(255, 236, 180, 255))
    for y in range(floor_y, h):
        t = (y - floor_y) / (h - floor_y)
        base = shade((126, 112, 118), 0.72 + 0.34 * t)
        d.line([(0, y), (w, y)], fill=base)
    for k in range(6):
        y = floor_y + round((h - floor_y) * (k / 6) ** 1.6)
        d.line([(0, y), (w, y)], fill=(92, 80, 92, 255))
    for k in range(-12, 13):
        d.line([(w // 2 + k * 18, floor_y), (w // 2 + k * 40, h)], fill=(92, 80, 92, 255))
    d.rectangle([0, floor_y, w, floor_y + 1], fill=shade(accent, 0.8))
    save(img.resize((w * 4, h * 4), Image.NEAREST), os.path.join(out, "stage_bg.png"))


def main():
    p = argparse.ArgumentParser(description="Generate temporary pixel art for a scaffolded pack entry")
    p.add_argument("--kind", required=True, choices=["fighter", "stage", "assist"])
    p.add_argument("--out", required=True)
    p.add_argument("--accent", default="#38bdf8")
    p.add_argument("--archetype", default="shoto")
    a = p.parse_args()
    accent = ImageColor.getrgb(a.accent)[:3]
    if a.kind == "fighter":
        fighter(a.out, accent, a.archetype)
    elif a.kind == "assist":
        assist(a.out, accent)
    else:
        stage(a.out, accent)


if __name__ == "__main__":
    main()
