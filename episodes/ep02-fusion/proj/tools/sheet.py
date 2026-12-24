# -*- coding: utf-8 -*-
"""把一个目录里的帧拼成缩略拼图，便于肉眼验收。

用法:
  python sheet.py DIR OUT.jpg [--cols 4] [--width 480] [--label 1]
"""
import argparse
import glob
import os

from PIL import Image, ImageDraw


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("src")
    ap.add_argument("out")
    ap.add_argument("--cols", type=int, default=4)
    ap.add_argument("--width", type=int, default=480)
    ap.add_argument("--label", type=int, default=1)
    ap.add_argument("--fps", type=float, default=30.0)
    args = ap.parse_args()

    files = sorted(glob.glob(os.path.join(args.src, "f_*.jpg")))
    if not files:
        raise SystemExit("no frames in " + args.src)

    imgs = []
    for f in files:
        im = Image.open(f).convert("RGB")
        h = int(im.height * args.width / im.width)
        im = im.resize((args.width, h), Image.LANCZOS)
        if args.label:
            idx = int(os.path.basename(f)[2:8])
            d = ImageDraw.Draw(im)
            d.rectangle([0, 0, 92, 20], fill=(0, 0, 0))
            d.text((4, 4), "t=%.2f" % (idx / args.fps), fill=(255, 220, 90))
        imgs.append(im)

    cols = args.cols
    rows = (len(imgs) + cols - 1) // cols
    cw, ch = imgs[0].size
    sheet = Image.new("RGB", (cols * cw, rows * ch), (10, 10, 14))
    for i, im in enumerate(imgs):
        sheet.paste(im, ((i % cols) * cw, (i // cols) * ch))
    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    sheet.save(args.out, quality=88)
    print("wrote", args.out, sheet.size, len(imgs), "frames")


if __name__ == "__main__":
    main()
