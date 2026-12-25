#!/usr/bin/env python3
"""
import-art.py — Checks the raw images in art-source/<fighter>/raw/, packs them into game-ready
sheets with dark-background previews, and (with --pack) installs them into an existing fighter.
"""
import argparse
import importlib.util
import json
import os
import re
import subprocess
import sys

from PIL import Image, ImageOps

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
SHEETS = ["base", "attacks", "specials", "throws", "vfx"]
EXTS = [".png", ".webp", ".jpg", ".jpeg"]

spec = importlib.util.spec_from_file_location("pack_sheet", os.path.join(HERE, "pack-sheet.py"))
pack_sheet = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pack_sheet)


def find_raw(folder, name):
    for ext in EXTS:
        path = os.path.join(folder, name + ext)
        if os.path.exists(path):
            return path
    return None


def check_sheet(path):
    """Returns (errors, warnings) in plain words for one raw 4x2 sheet."""
    img = Image.open(path).convert("RGBA")
    w, h = img.size
    errors, warnings = [], []
    if w < 1024 or h < 512:
        warnings.append(f"圖片偏小（{w}x{h}），建議至少 1024x512")
    if not 1.6 <= w / h <= 2.4:
        errors.append(f"比例不對（{w}x{h}），請用 16:9 的橫圖")
    px = img.load()
    corners = [px[2, 2], px[w - 3, 2], px[2, h - 3], px[w - 3, h - 3]]
    key = pack_sheet.detect_key_color(img)
    if not all(a <= 8 or pack_sheet.is_bg_pixel(r, g, b, key, 48) for r, g, b, a in corners):
        errors.append("背景不是純綠色（#00FF00），無法去背")
        return errors, warnings
    cw, ch = w // 4, h // 2
    # Judge on a small copy: fast, and stray single pixels do not matter
    for i in range(8):
        cell = img.crop((i % 4 * cw, i // 4 * ch, (i % 4 + 1) * cw, (i // 4 + 1) * ch))
        cell.thumbnail((200, 200), Image.NEAREST)
        cp = cell.load()
        tw, th = cell.size

        def solid(x, y):
            r, g, b, a = cp[x, y]
            return a > 20 and not pack_sheet.is_bg_pixel(r, g, b, key, 48)

        filled = sum(solid(x, y) for y in range(th) for x in range(tw))
        if filled < tw * th * 0.01:
            errors.append(f"第 {i + 1} 格是空的，動作不足 8 個")
            continue
        edge = sum(solid(x, y) for x in range(tw) for y in (0, th - 1))
        edge += sum(solid(x, y) for y in range(th) for x in (0, tw - 1))
        if edge > 3:
            errors.append(f"第 {i + 1} 格的圖超出格子邊界，會被切掉")
    return errors, warnings


def mirror_cells(path, poses):
    """Turns single poses around, e.g. a flying pose drawn with the head on the wrong side."""
    img = Image.open(path)
    w, h = img.width // 4, img.height // 2
    for n in poses:
        x, y = (n - 1) % 4 * w, (n - 1) // 4 * h
        img.paste(ImageOps.mirror(img.crop((x, y, x + w, y + h))), (x, y))
    img.save(path)


def pack_portrait(src, out):
    img = Image.open(src).convert("RGBA")
    side = min(img.size)
    left = (img.width - side) // 2
    # Crop from the top so a tall picture keeps the head
    img.crop((left, 0, left + side, side)).resize((768, 768), Image.LANCZOS).save(out, "PNG")


def main():
    ap = argparse.ArgumentParser(description="Check and import raw fighter art")
    ap.add_argument("--fighter", required=True, help="fighter id, or all")
    ap.add_argument("--pack", default=None, help="install into packs/<pack>/fighters/<fighter>")
    ap.add_argument("--flip-throw", default="", help="mirror these poses of throws.png, e.g. 6 or 6,8 (one fighter only)")
    args = ap.parse_args()
    if not re.fullmatch(r"([1-8](,[1-8])*)?", args.flip_throw) or (args.flip_throw and args.fighter == "all"):
        sys.exit("❌ --flip-throw 請填 1 到 8 的格號（逗號分隔），一次一位角色")
    for value in (args.fighter, args.pack):
        if value is not None and not re.fullmatch(r"[a-z][a-z0-9_-]{1,31}", value):
            sys.exit(f"❌ 名稱不合規則：{value}（請用小寫英文、數字、底線）")

    if args.fighter == "all":
        # Each fighter is checked (and installed) on its own, so one bad set does not block the others
        base = os.path.join(ROOT, "art-source")
        ids = sorted(d for d in os.listdir(base) if os.path.isdir(os.path.join(base, d, "raw")))
        extra = ["--pack", args.pack] if args.pack else []
        jobs = [subprocess.Popen([sys.executable, os.path.abspath(__file__), "--fighter", i], stdout=subprocess.PIPE,
                                 stderr=subprocess.STDOUT, text=True) for i in ids] if not extra else None
        failed = 0
        for n, i in enumerate(ids):
            if jobs:
                print(jobs[n].communicate()[0], end="", flush=True)
                failed += jobs[n].returncode != 0
            else:
                failed += subprocess.run([sys.executable, os.path.abspath(__file__), "--fighter", i, *extra]).returncode != 0
        sys.exit(1 if failed else 0)

    raw = os.path.join(ROOT, "art-source", args.fighter, "raw")
    if not os.path.isdir(raw):
        sys.exit(f"❌ 找不到 art-source/{args.fighter}/raw/")
    target = None
    if args.pack:
        target = os.path.join(ROOT, "packs", args.pack, "fighters", args.fighter)
        if not os.path.exists(os.path.join(target, "fighter.visuals.json")):
            sys.exit(f"❌ packs/{args.pack} 還沒有角色 {args.fighter}，請先執行 npm run forge:new-fighter")

    out = os.path.join(ROOT, "reports", "art", args.fighter)
    os.makedirs(out, exist_ok=True)
    print(f"\n🎨 檢查 art-source/{args.fighter}/raw/\n")
    ready, bad, missing = [], 0, []
    for name in SHEETS + ["portrait"]:
        src = find_raw(raw, name)
        if not src:
            missing.append(name)
            print(f"  ⬜ {name}：還沒有圖")
            continue
        try:
            errors, warnings = ([], []) if name == "portrait" else check_sheet(src)
            packed = os.path.join(out, f"{name}.png")
            if not errors:
                if name == "portrait":
                    pack_portrait(src, packed)
                else:
                    subprocess.run(
                        [sys.executable, os.path.join(HERE, "pack-sheet.py"), "--input", src, "--output", packed,
                         "--qa", os.path.join(out, f"{name}_preview.png"), "--mode", "vfx" if name == "vfx" else "fighter"],
                        check=True, stdout=subprocess.DEVNULL)
        except (OSError, subprocess.CalledProcessError) as err:
            errors, warnings = [f"無法處理這張圖：{err}"], []
        if not errors and name == "throws" and args.flip_throw:
            for file in (packed, os.path.join(out, "throws_preview.png")):
                mirror_cells(file, [int(n) for n in args.flip_throw.split(",")])
        print(f"  {'❌' if errors else '✅'} {name}")
        for line in errors + warnings:
            print(f"      - {line}")
        if errors:
            bad += 1
        else:
            ready.append((name, packed))

    if ready:
        print(f"\n  預覽圖：reports/art/{args.fighter}/")
    if bad:
        print(f"\n❌ 有 {bad} 張需要重產，沒有任何圖裝進遊戲。\n")
        sys.exit(1)
    if not target:
        print("\n" + ("⬜ 還缺：" + "、".join(missing) if missing else "✅ 全部通過") + "\n")
        return
    if not ready:
        sys.exit("\n❌ 沒有可以匯入的圖。\n")

    subprocess.run(["node", os.path.join(HERE, "undo.mjs"), "--snapshot"], cwd=ROOT, check=True)
    for name, packed in ready:
        with open(packed, "rb") as src, open(os.path.join(target, f"{name}.png"), "wb") as dst:
            dst.write(src.read())
    visuals_path = os.path.join(target, "fighter.visuals.json")
    with open(visuals_path, encoding="utf8") as fh:
        visuals = json.load(fh)
    # Fighters made before throw art existed: start using it
    if any(n == "throws" for n, _ in ready) and "THROW" not in visuals["frameMap"]:
        if not any(s["id"] == "throws" for s in visuals["sheets"]):
            visuals["sheets"].append({"id": "throws", "url": "./throws.png", "cols": 4, "rows": 2, "preKeyed": True,
                                      "standRefCell": 0, "scaleFrom": "base"})
        cells = [{"sheetId": "throws", "index": i} for i in range(8)]
        visuals["frameMap"].update({"THROW": cells[:4], "THROWN": cells[4:]})
        with open(visuals_path, "w", encoding="utf8") as fh:
            fh.write(json.dumps(visuals, indent=2, ensure_ascii=False) + "\n")
    used = json.dumps(visuals)
    print(f"\n✅ 已裝進 packs/{args.pack}/fighters/{args.fighter}/：" + "、".join(n for n, _ in ready))
    for name, _ in ready:
        if f"{name}.png" not in used:
            print(f"  ⚠️  {name}.png 已放入，但 fighter.visuals.json 還沒有使用它")
    print("   下一步：npm run validate:all，然後 npm run dev 看效果\n")


if __name__ == "__main__":
    main()
