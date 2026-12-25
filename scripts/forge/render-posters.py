#!/usr/bin/env python3
"""
render-posters.py — Pure-PIL (zero numpy) zero-cost arcade marketing poster generator.
Outputs crisp 16:9 VS poster, 9:16 vertical story, 1200x630 og:image, 1080x1080 challenger card,
and 1280x720 controls quick-reference card.
"""
import argparse
import json
import os
from PIL import Image, ImageColor, ImageDraw, ImageEnhance, ImageFont, ImageOps


def load_font(size):
    candidates = [
        "/System/Library/Fonts/PingFang.ttc",
        "/System/Library/Fonts/STHeiti Medium.ttc",
        "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
        "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc",
        "C:\\Windows\\Fonts\\msjhbd.ttc",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    ]
    for path in candidates:
        if os.path.exists(path):
            try:
                return ImageFont.truetype(path, size)
            except Exception:
                continue
    return ImageFont.load_default()


def draw_gradient_bg(w, h, c1, c2):
    img = Image.new("RGB", (w, h), c1)
    draw = ImageDraw.Draw(img)
    for y in range(h):
        t = y / max(1, h - 1)
        r = int(c1[0] * (1 - t) + c2[0] * t)
        g = int(c1[1] * (1 - t) + c2[1] * t)
        b = int(c1[2] * (1 - t) + c2[2] * t)
        draw.line([(0, y), (w, y)], fill=(r, g, b))
    # Subtle arcade diagonal scan bands
    for x in range(-h, w, 96):
        draw.line([(x, 0), (x + h // 2, h)], fill=(255, 255, 255, 10), width=2)
    return img


def draw_frame_border(draw, w, h, color=(250, 204, 21)):
    draw.rectangle([18, 18, w - 19, h - 19], outline=color, width=5)
    draw.rectangle([28, 28, w - 29, h - 29], outline=(56, 189, 248), width=2)


GOLD = (250, 204, 21)
WHITE = (248, 250, 252)


def text(draw, xy, value, size, fill, max_width=None, anchor="mm"):
    """Outlined text that shrinks until it fits, so long names never run off the card."""
    font = load_font(size)
    while max_width and size > 14 and draw.textlength(value, font=font) > max_width:
        size -= 2
        font = load_font(size)
    draw.text(xy, value, font=font, fill=fill, anchor=anchor, stroke_width=max(2, size // 14), stroke_fill=(8, 12, 24))


def backdrop(w, h, spec, dim=0.38):
    art = spec.get("stageArt")
    if not art:
        return draw_gradient_bg(w, h, (15, 23, 42), (30, 27, 75))
    img = ImageOps.fit(Image.open(art).convert("RGB"), (w, h), Image.LANCZOS)
    return ImageEnhance.Brightness(img).enhance(dim)


def paste_art(img, who, box, flip=False):
    """Hero art cropped to `box` from the top (faces stay in frame) with the fighter's colour as frame."""
    x0, y0, x1, y1 = box
    size = (x1 - x0, y1 - y0)
    color = ImageColor.getrgb(who["color"])[:3]
    panel = Image.new("RGB", size, tuple(c // 3 for c in color))
    if who.get("art"):
        src = Image.open(who["art"]).convert("RGBA")
        src = ImageOps.fit(src, size, Image.LANCZOS, centering=(0.5, 0.0))
        if flip:
            src = ImageOps.mirror(src)
        panel.paste(src, (0, 0), src)
    img.paste(panel, (x0, y0))
    ImageDraw.Draw(img).rectangle([x0, y0, x1, y1], outline=color, width=6)


def make_vs_poster(out_path, spec):
    w, h = 1280, 720
    img = backdrop(w, h, spec)
    draw = ImageDraw.Draw(img)
    paste_art(img, spec["p1"], (70, 140, 520, 570))
    paste_art(img, spec["p2"], (760, 140, 1210, 570), flip=True)
    draw_frame_border(draw, w, h)
    text(draw, (w // 2, 84), spec["title"], 56, GOLD, w - 140)
    text(draw, (w // 2, 350), "VS", 130, GOLD)
    for who, x in ((spec["p1"], 295), (spec["p2"], 985)):
        text(draw, (x, 616), who["name"], 54, ImageColor.getrgb(who["color"]), 440)
        text(draw, (x, 664), who["enName"], 24, WHITE, 440)
    img.save(out_path, "PNG")


def make_story_poster(out_path, spec):
    w, h = 720, 1280
    img = backdrop(w, h, spec)
    draw = ImageDraw.Draw(img)
    paste_art(img, spec["p1"], (60, 180, 440, 580))
    paste_art(img, spec["p2"], (280, 680, 660, 1080), flip=True)
    draw_frame_border(draw, w, h)
    text(draw, (w // 2, 105), spec["title"], 54, GOLD, w - 110)
    text(draw, (w // 2, 632), "VS", 100, GOLD)
    text(draw, (555, 500), spec["p1"]["name"], 50, ImageColor.getrgb(spec["p1"]["color"]), 210)
    text(draw, (165, 1000), spec["p2"]["name"], 50, ImageColor.getrgb(spec["p2"]["color"]), 210)
    text(draw, (w // 2, 1160), "PLAY NOW IN BROWSER", 34, WHITE, w - 110)
    if spec.get("url"):
        text(draw, (w // 2, 1212), spec["url"], 24, (203, 213, 225), w - 110)
    img.save(out_path, "PNG")


def make_og_image(out_path, spec):
    w, h = 1200, 630
    img = backdrop(w, h, spec)
    draw = ImageDraw.Draw(img)
    paste_art(img, spec["p1"], (60, 90, 380, 540))
    paste_art(img, spec["p2"], (820, 90, 1140, 540), flip=True)
    draw_frame_border(draw, w, h)
    text(draw, (w // 2, 240), spec["title"], 60, GOLD, 410)
    text(draw, (w // 2, 330), "2.5D PIXEL FIGHTER", 32, WHITE, 410)
    if spec.get("url"):
        text(draw, (w // 2, 420), spec["url"], 24, (203, 213, 225), 410)
    img.save(out_path, "PNG")


def make_challenger_card(out_path, spec):
    w, h = 1080, 1080
    who = spec["fighter"]
    img = backdrop(w, h, spec, 0.3)
    draw = ImageDraw.Draw(img)
    paste_art(img, who, (240, 200, 840, 800))
    draw_frame_border(draw, w, h, color=(244, 114, 182))
    text(draw, (w // 2, 120), "CHALLENGER APPROACHING!", 58, GOLD, w - 120)
    text(draw, (w // 2, 868), who["name"], 88, ImageColor.getrgb(who["color"]), w - 160)
    text(draw, (w // 2, 940), "  ".join(t for t in (who["enName"], who.get("role")) if t), 32, WHITE, w - 160)
    text(draw, (w // 2, 1008), spec["title"], 32, (203, 213, 225), w - 160)
    img.save(out_path, "PNG")


def make_controls_card(out_path, title, url_text):
    w, h = 1280, 720
    img = draw_gradient_bg(w, h, (11, 16, 32), (17, 24, 39))
    draw = ImageDraw.Draw(img)
    draw_frame_border(draw, w, h, color=(56, 189, 248))
    draw.text((w // 2, 76), f"{title} · CONTROLS QUICK GUIDE", font=load_font(42), fill=(250, 204, 21), anchor="mm")

    cols = [
        ("KEYBOARD (P1)", [
            "Move : W A S D",
            "Punch: F / G / H (L/M/H)",
            "Kick : V / B / N (L/M/H)",
            "Throw: R   Assist: T",
            "Roll : L-Shift  MAX: E",
        ], 90),
        ("XBOX GAMEPAD", [
            "Move : D-Pad / Stick",
            "Punch: X / Y / RB",
            "Kick : A / B / RT",
            "Throw: LB  Assist: LT",
            "Roll : LS  MAX: RS",
        ], 490),
        ("MOBILE / SHARE", [
            "Touch 4+1 or 6-btn layout",
            "Auto-detects touch input",
            "Super: 236236 + P/K",
            "EX   : 2P / 2K (1 Bar)",
            *([f"URL  : {url_text[:28]}"] if url_text else []),
        ], 890),
    ]
    f_h = load_font(28)
    f_b = load_font(24)
    for heading, lines, x in cols:
        draw.rectangle([x - 20, 150, x + 320, 560], fill=(15, 23, 42), outline=(71, 85, 105), width=2)
        draw.text((x, 185), heading, font=f_h, fill=(56, 189, 248))
        for i, line in enumerate(lines):
            draw.text((x, 260 + i * 56), line, font=f_b, fill=(226, 232, 240))

    draw.text((w // 2, 640), "48Hz DETERMINISTIC ARCADE ENGINE · ZERO DEPENDENCIES", font=load_font(24), fill=(148, 163, 184), anchor="mm")
    img.save(out_path, "PNG")


def main():
    parser = argparse.ArgumentParser(description="Generate OpenFighter EX marketing posters (pure PIL)")
    parser.add_argument("--out", required=True)
    parser.add_argument("--spec", required=True, help="JSON from concept-and-marketing.mjs: title, url, p1, p2, fighter, stageArt")
    args = parser.parse_args()
    spec = json.loads(args.spec)

    os.makedirs(args.out, exist_ok=True)
    for fname, fn in (
        ("poster_vs_16x9.png", make_vs_poster),
        ("poster_story_9x16.png", make_story_poster),
        ("og_share_1200x630.png", make_og_image),
        ("card_challenger_1080x1080.png", make_challenger_card),
    ):
        dst = os.path.join(args.out, fname)
        fn(dst, spec)
        print(f"Generated: {dst}")
    dst = os.path.join(args.out, "card_controls_1280x720.png")
    make_controls_card(dst, spec["title"], spec.get("url", ""))
    print(f"Generated: {dst}")


if __name__ == "__main__":
    main()
