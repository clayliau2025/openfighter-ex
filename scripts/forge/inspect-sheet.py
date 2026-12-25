#!/usr/bin/env python3
"""
inspect-sheet.py — Pure-PIL (zero numpy) sprite/VFX sheet quality auditor.
Checks PNG dimensions, RGBA mode, file size (< 20 MB), 10px inset border safety,
green/magenta chroma spill (< 0.5%), and per-cell foot baseline alignment.
"""
import argparse
import json
import os
import sys
from PIL import Image


def is_green_spill(r, g, b):
    return g >= 120 and g - max(r, b) >= 45


def is_magenta_spill(r, g, b):
    return r >= 120 and b >= 120 and min(r, b) - g >= 45


def touches_transparency(px, x, y, w, h):
    for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
        nx, ny = x + dx, y + dy
        if 0 <= nx < w and 0 <= ny < h and px[nx, ny][3] <= 24:
            return True
    return False


def inspect_png(path, cols=4, rows=2, expect_w=1024, expect_h=512, inset=10, foot_y=230, strict_inset=False,
                kind="sprite", foot_cells=None):
    errors = []
    warnings = []

    if not os.path.exists(path):
        return {"ok": False, "path": path, "errors": ["File does not exist"], "warnings": []}

    size_bytes = os.path.getsize(path)
    if size_bytes >= 20 * 1024 * 1024:
        errors.append(f"File exceeds 20 MB limit ({size_bytes / (1024 * 1024):.2f} MB)")

    with open(path, "rb") as fh:
        header = fh.read(26)
    if header[:8] != b"\x89PNG\r\n\x1a\n":
        errors.append("Not a valid PNG signature")
        return {"ok": False, "path": path, "errors": errors, "warnings": warnings}
    color_type = header[25]
    if color_type != 6:
        errors.append(f"PNG colorType must be 6 (32-bit RGBA), got {color_type}")

    img = Image.open(path).convert("RGBA")
    w, h = img.size
    if expect_w and w != expect_w:
        warnings.append(f"Expected width {expect_w}, got {w}")
    if expect_h and h != expect_h:
        warnings.append(f"Expected height {expect_h}, got {h}")

    px = img.load()
    cell_w = w // cols
    cell_h = h // rows

    opaque_total = 0
    green_spill = 0
    magenta_spill = 0
    inset_violations = 0
    baselines = []

    for row in range(rows):
        for col in range(cols):
            ox = col * cell_w
            oy = row * cell_h
            max_y = -1
            for y in range(cell_h):
                for x in range(cell_w):
                    r, g, b, a = px[ox + x, oy + y]
                    if a <= 24:
                        continue
                    opaque_total += 1
                    if y > max_y:
                        max_y = y
                    # Background residue sits on the cut-out edge; a green shirt inside the outline is not spill.
                    green, magenta = is_green_spill(r, g, b), is_magenta_spill(r, g, b)
                    if (green or magenta) and touches_transparency(px, ox + x, oy + y, w, h):
                        green_spill += green
                        magenta_spill += magenta
                    if x < inset or x >= cell_w - inset or y < inset or y >= cell_h - inset:
                        inset_violations += 1
            if max_y >= 0:
                baselines.append({"cell": row * cols + col, "footY": max_y, "delta": max_y - foot_y})

    spill_green_pct = (green_spill / opaque_total * 100.0) if opaque_total else 0.0
    spill_mag_pct = (magenta_spill / opaque_total * 100.0) if opaque_total else 0.0
    max_spill_pct = max(spill_green_pct, spill_mag_pct)

    if max_spill_pct >= 0.5:
        msg = f"Chroma spill >= 0.5% (green={spill_green_pct:.2f}%, magenta={spill_mag_pct:.2f}%)"
        # Effects have no outline and may really be green or pink, so a person has to decide.
        (warnings if kind == "vfx" else errors).append(msg)

    if inset_violations > 0:
        msg = f"{inset_violations} opaque pixel(s) found inside {inset}px cell inset margin"
        if strict_inset:
            errors.append(msg)
        else:
            warnings.append(msg)

    baseline_drift = [
        b for b in baselines
        if abs(b["delta"]) > 6 and (foot_cells is None or b["cell"] in foot_cells)
    ]
    if baseline_drift:
        warnings.append(
            f"cell(s) {', '.join(str(b['cell']) for b in baseline_drift)} deviate >6px from foot baseline y={foot_y}"
        )

    return {
        "ok": len(errors) == 0,
        "path": path,
        "width": w,
        "height": h,
        "colorType": color_type,
        "sizeBytes": size_bytes,
        "opaquePixels": opaque_total,
        "greenSpillPct": round(spill_green_pct, 4),
        "magentaSpillPct": round(spill_mag_pct, 4),
        "insetViolations": inset_violations,
        "baselines": baselines,
        "errors": errors,
        "warnings": warnings,
    }


def main():
    parser = argparse.ArgumentParser(description="Inspect sprite/VFX sheet quality (pure PIL)")
    parser.add_argument("--path", required=True)
    parser.add_argument("--cols", type=int, default=4)
    parser.add_argument("--rows", type=int, default=2)
    parser.add_argument("--expect-w", type=int, default=1024)
    parser.add_argument("--expect-h", type=int, default=512)
    parser.add_argument("--inset", type=int, default=10)
    parser.add_argument("--foot-y", type=int, default=230)
    parser.add_argument("--strict-inset", action="store_true")
    parser.add_argument("--kind", choices=["sprite", "vfx"], default="sprite")
    parser.add_argument("--foot-cells", default="all", help="all | none | comma-separated cells that must stand on the ground")
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()

    result = inspect_png(
        args.path,
        cols=args.cols,
        rows=args.rows,
        expect_w=args.expect_w,
        expect_h=args.expect_h,
        inset=args.inset,
        foot_y=args.foot_y,
        strict_inset=args.strict_inset,
        kind=args.kind,
        foot_cells=None if args.foot_cells == "all" else [int(c) for c in args.foot_cells.split(",") if c.isdigit()],
    )
    if args.json:
        print(json.dumps(result, ensure_ascii=False))
    else:
        status = "PASS" if result["ok"] else "FAIL"
        print(f"[{status}] {args.path} ({result.get('width')}x{result.get('height')}, spill={max(result.get('greenSpillPct', 0), result.get('magentaSpillPct', 0))}%, inset={result.get('insetViolations', 0)})")
        for w in result["warnings"]:
            print(f"  WARN: {w}")
        for e in result["errors"]:
            print(f"  ERR : {e}")
    sys.exit(0 if result["ok"] else 1)


if __name__ == "__main__":
    main()
