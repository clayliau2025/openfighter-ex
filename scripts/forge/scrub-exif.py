#!/usr/bin/env python3
"""
scrub-exif.py — Pure-PIL EXIF/GPS/device metadata stripper for user reference photos.
"""
import argparse
import os
from PIL import Image, ImageOps

IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp"}


def strip_file(in_path, out_path):
    with Image.open(in_path) as im:
        clean = ImageOps.exif_transpose(im)
        mode = clean.mode
        ext = os.path.splitext(out_path)[1].lower()
        if ext in (".jpg", ".jpeg"):
            if mode not in ("RGB", "L"):
                clean = clean.convert("RGB")
            stripped = Image.new(clean.mode, clean.size)
            stripped.putdata(list(clean.getdata()))
            os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
            stripped.save(out_path, "JPEG", quality=92)
        else:
            if mode not in ("RGBA", "RGB", "L"):
                clean = clean.convert("RGBA")
            stripped = Image.new(clean.mode, clean.size)
            stripped.putdata(list(clean.getdata()))
            os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
            stripped.save(out_path, "PNG")


def main():
    parser = argparse.ArgumentParser(description="Strip EXIF/GPS metadata from photo(s)")
    parser.add_argument("--input", required=True)
    parser.add_argument("--output", required=True)
    args = parser.parse_args()

    if os.path.isdir(args.input):
        count = 0
        for root, _, files in os.walk(args.input):
            for fname in files:
                if os.path.splitext(fname)[1].lower() not in IMAGE_EXTS:
                    continue
                src = os.path.join(root, fname)
                rel = os.path.relpath(src, args.input)
                dst = os.path.join(args.output, rel)
                strip_file(src, dst)
                count += 1
        print(f"Scrubbed EXIF from {count} image(s) -> {args.output}")
    else:
        strip_file(args.input, args.output)
        print(f"Scrubbed EXIF: {args.input} -> {args.output}")


if __name__ == "__main__":
    main()
