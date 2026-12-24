# -*- coding: utf-8 -*-
"""模板回归校验：渲染同一批时刻，与基准工程逐像素比对。

用法:
  python verify_template.py <模板工程根> <基准工程根> [--times "1,10,26.6"]
"""
import argparse
import io
import os
import sys

import numpy as np
from PIL import Image
from playwright.sync_api import sync_playwright


def shots(root, times):
    engine = os.path.abspath(os.path.join(root, "engine", "index.html"))
    out = []
    with sync_playwright() as p:
        b = p.chromium.launch(channel="chrome", args=["--disable-gpu"])
        pg = b.new_page(viewport={"width": 1920, "height": 1080}, device_scale_factor=1)
        errs = []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.goto("file:///" + engine.replace("\\", "/") + "?capture=1")
        pg.wait_for_function("window.READY === true", timeout=30000)
        for t in times:
            pg.evaluate("(t)=>window.renderAt(t)", t)
            png = pg.screenshot(type="png")
            out.append(np.asarray(Image.open(io.BytesIO(png)).convert("RGB"), dtype=np.int16))
        b.close()
        if errs:
            print("!! page errors:", errs[:3])
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("tpl")
    ap.add_argument("base")
    ap.add_argument("--times", default="1.0,10.0,26.6,46.0,52.3,64.5,88.6,100.6,128.5,176.6,200.5,216.0")
    args = ap.parse_args()
    times = [float(x) for x in args.times.split(",")]
    a = shots(args.tpl, times)
    b = shots(args.base, times)
    worst = 0.0
    for t, x, y in zip(times, a, b):
        d = np.abs(x - y)
        mean = float(d.mean())
        mx = int(d.max())
        pct = float((d.max(axis=2) > 8).mean() * 100)
        worst = max(worst, pct)
        print("t=%7.2f  平均差 %.3f  最大差 %3d  差异像素 %.3f%%  %s"
              % (t, mean, mx, pct, "OK" if pct < 0.5 else "有差异"))
    print("\n结论：%s" % ("模板与基准一致" if worst < 0.5 else "存在差异，需检查"))
    return 0 if worst < 0.5 else 1


if __name__ == "__main__":
    sys.exit(main())
