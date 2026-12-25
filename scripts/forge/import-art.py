#!/usr/bin/env python3
"""
import-art.py — Checks the raw images in art-source/<fighter>/raw/ or art-source/assists/<partner>/raw/,
packs them into game-ready sheets with dark-background previews, and (with --pack) installs them.
A partner that is not in the pack yet is created from the assist.json next to its art.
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


def import_all(args):
    """Each character is checked (and installed) on its own, so one bad set does not block the others."""
    flag, wanted = ("--assist", args.assist) if args.assist else ("--fighter", args.fighter)
    base = os.path.join(ROOT, "art-source", "assists") if args.assist else os.path.join(ROOT, "art-source")
    ids = sorted(d for d in os.listdir(base) if os.path.isdir(os.path.join(base, d, "raw"))) if os.path.isdir(base) else []
    command = [sys.executable, os.path.abspath(__file__), flag]
    if args.pack:
        # Installing takes a snapshot, so one at a time
        failed = sum(subprocess.run([*command, i, "--pack", args.pack]).returncode != 0 for i in ids)
    else:
        jobs = [subprocess.Popen([*command, i], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True) for i in ids]
        failed = 0
        for job in jobs:
            print(job.communicate()[0], end="", flush=True)
            failed += job.returncode != 0
    sys.exit(1 if failed else 0)


def read_json(path):
    with open(path, encoding="utf8") as fh:
        return json.load(fh)


def write_json(path, data):
    with open(path, "w", encoding="utf8") as fh:
        fh.write(json.dumps(data, indent=2, ensure_ascii=False) + "\n")


def create_assist(cid, pack, design):
    """First install: build the partner from the design next to the art."""
    subprocess.run(["node", os.path.join(HERE, "scaffold.mjs"), "--assist", "--id", cid, "--name", design["spec"]["name"],
                    "--en", design.get("uiMeta", {}).get("enName", cid.upper()), "--pack", pack],
                   cwd=ROOT, check=True, stdout=subprocess.DEVNULL)
    write_json(os.path.join(ROOT, "packs", pack, "assists", cid, "assist.json"), {**design, "packId": pack})


def main():
    ap = argparse.ArgumentParser(description="Check and import raw fighter or partner art")
    who = ap.add_mutually_exclusive_group(required=True)
    who.add_argument("--fighter", help="fighter id, or all")
    who.add_argument("--assist", help="partner id, or all")
    ap.add_argument("--pack", default=None, help="install into packs/<pack>/")
    ap.add_argument("--flip-throw", default="", help="mirror these poses of throws.png, e.g. 6 or 6,8 (one fighter only)")
    ap.add_argument("--flip-pose", default="", help="mirror these poses of a partner's sheet.png, e.g. 4 (one partner only)")
    args = ap.parse_args()
    cid = args.assist or args.fighter
    flips = args.flip_pose if args.assist else args.flip_throw
    if (args.flip_throw and args.assist) or (args.flip_pose and args.fighter):
        sys.exit("❌ --flip-throw 用於角色的摔技圖，--flip-pose 用於幫手的動作圖")
    if not re.fullmatch(r"([1-8](,[1-8])*)?", flips) or (flips and cid == "all"):
        sys.exit("❌ 要翻轉的格號請填 1 到 8（逗號分隔），一次一位")
    for value in (cid, args.pack):
        if value is not None and not re.fullmatch(r"[a-z][a-z0-9_-]{1,31}", value):
            sys.exit(f"❌ 名稱不合規則：{value}（請用小寫英文、數字、底線）")
    if cid == "all":
        import_all(args)

    source = f"art-source/{'assists/' if args.assist else ''}{cid}"
    raw = os.path.join(ROOT, source, "raw")
    if not os.path.isdir(raw):
        sys.exit(f"❌ 找不到 {source}/raw/")
    design_path = os.path.join(ROOT, source, "assist.json")
    design = read_json(design_path) if args.assist and os.path.exists(design_path) else None
    if design and not design["id"] == design["spec"]["id"] == cid:
        sys.exit(f"❌ {source}/assist.json 的 id 與 spec.id 必須是 {cid}")

    target, create = None, False
    if args.pack:
        target = os.path.join(ROOT, "packs", args.pack, "assists" if args.assist else "fighters", cid)
        if not os.path.exists(os.path.join(target, "assist.json" if args.assist else "fighter.visuals.json")):
            create = design is not None
            if not create:
                hint = "forge:new-assist" if args.assist else "forge:new-fighter"
                sys.exit(f"❌ packs/{args.pack} 還沒有 {cid}，請先執行 npm run {hint}")

    if args.assist:
        installed = design if create or not target else read_json(os.path.join(target, "assist.json"))
        needs_vfx = bool(installed and installed.get("visuals", {}).get("vfxUrl"))
        sheets = ["sheet"] + (["vfx"] if needs_vfx or find_raw(raw, "vfx") else [])
    else:
        sheets = SHEETS

    label = f"assist-{cid}" if args.assist else cid
    out = os.path.join(ROOT, "reports", "art", label)
    os.makedirs(out, exist_ok=True)
    print(f"\n🎨 檢查 {source}/raw/\n")
    ready, bad, missing = [], 0, []
    for name in sheets + ["portrait"]:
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
        if not errors and flips and name == ("sheet" if args.assist else "throws"):
            for file in (packed, os.path.join(out, f"{name}_preview.png")):
                mirror_cells(file, [int(n) for n in flips.split(",")])
        print(f"  {'❌' if errors else '✅'} {name}")
        for line in errors + warnings:
            print(f"      - {line}")
        if errors:
            bad += 1
        else:
            ready.append((name, packed))

    if ready:
        print(f"\n  預覽圖：reports/art/{label}/")
    if bad:
        print(f"\n❌ 有 {bad} 張需要重產，沒有任何圖裝進遊戲。\n")
        sys.exit(1)
    if not target:
        print("\n" + ("⬜ 還缺：" + "、".join(missing) if missing else "✅ 全部通過") + "\n")
        return
    if not ready:
        sys.exit("\n❌ 沒有可以匯入的圖。\n")
    if create and missing:
        sys.exit("\n❌ 第一次裝進遊戲需要全部的圖，還缺：" + "、".join(missing) + "\n")

    if create:
        create_assist(cid, args.pack, design)  # takes its own snapshot
    else:
        subprocess.run(["node", os.path.join(HERE, "undo.mjs"), "--snapshot"], cwd=ROOT, check=True)
    for name, packed in ready:
        with open(packed, "rb") as src, open(os.path.join(target, f"{name}.png"), "wb") as dst:
            dst.write(src.read())
    manifest_path = os.path.join(target, "assist.json" if args.assist else "fighter.visuals.json")
    manifest = read_json(manifest_path)
    if args.assist and any(n == "vfx" for n, _ in ready) and not manifest.get("visuals", {}).get("vfxUrl"):
        manifest.setdefault("visuals", {})["vfxUrl"] = "./vfx.png"
        write_json(manifest_path, manifest)
    # Fighters made before throw art existed: start using it
    if args.fighter and any(n == "throws" for n, _ in ready) and "THROW" not in manifest["frameMap"]:
        if not any(s["id"] == "throws" for s in manifest["sheets"]):
            manifest["sheets"].append({"id": "throws", "url": "./throws.png", "cols": 4, "rows": 2, "preKeyed": True,
                                       "standRefCell": 0, "scaleFrom": "base"})
        cells = [{"sheetId": "throws", "index": i} for i in range(8)]
        manifest["frameMap"].update({"THROW": cells[:4], "THROWN": cells[4:]})
        write_json(manifest_path, manifest)
    used = json.dumps(manifest)
    print(f"\n✅ 已裝進 {os.path.relpath(target, ROOT)}/：" + "、".join(n for n, _ in ready))
    for name, _ in ready:
        if f"{name}.png" not in used:
            print(f"  ⚠️  {name}.png 已放入，但 {os.path.basename(manifest_path)} 還沒有使用它")
    print("   下一步：npm run validate:all，然後 npm run dev 看效果\n")


if __name__ == "__main__":
    main()
