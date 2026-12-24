# -*- coding: utf-8 -*-
"""逐帧渲染推演引擎，输出 JPEG 序列。

用法:
  python capture.py --out DIR [--start F0] [--end F1] [--step N] [--quality 95]
"""
import argparse
import base64
import os
import sys
import time

from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
ENGINE = os.path.abspath(os.path.join(HERE, "..", "engine", "index.html"))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    ap.add_argument("--start", type=int, default=0)
    ap.add_argument("--end", type=int, default=-1)
    ap.add_argument("--step", type=int, default=1)
    ap.add_argument("--quality", type=int, default=95)
    ap.add_argument("--times", default="", help="逗号分隔的秒数，只渲染这些时刻")
    args = ap.parse_args()

    os.makedirs(args.out, exist_ok=True)

    with sync_playwright() as p:
        launch_kwargs = {"args": ["--disable-gpu", "--force-color-profile=srgb"]}
        exe = os.environ.get("CHROME_EXE")
        if exe and os.path.exists(exe):
            launch_kwargs["executable_path"] = exe
        else:
            launch_kwargs["channel"] = "chrome"
        browser = p.chromium.launch(**launch_kwargs)
        page = browser.new_page(viewport={"width": 1920, "height": 1080}, device_scale_factor=1)
        errors = []
        page.on("pageerror", lambda e: (errors.append(str(e)), print("PAGEERROR:", e, file=sys.stderr, flush=True)))
        page.on("console", lambda m: (errors.append("console: " + m.text), print("CONSOLE:", m.text, file=sys.stderr, flush=True)) if m.type == "error" else None)
        page.goto("file:///" + ENGINE.replace("\\", "/") + "?capture=1")
        try:
            page.wait_for_function("window.READY === true", timeout=30000)
        except Exception:
            print("NOT READY. errors:", errors[:10], file=sys.stderr)
            print("body:", page.evaluate("document.body.innerHTML.slice(0,300)"), file=sys.stderr)
            raise
        if errors:
            print("PAGE ERRORS:", errors[:5], file=sys.stderr)

        fps = page.evaluate("window.TL.fps")
        total = int(round(page.evaluate("window.TL.duration") * fps))

        if args.times:
            frames = [int(round(float(x) * fps)) for x in args.times.split(",") if x.strip()]
        else:
            end = total if args.end < 0 else min(args.end, total)
            frames = list(range(args.start, end, args.step))

        t0 = time.time()
        for i, f in enumerate(frames):
            data = page.evaluate(
                """(f) => { window.renderFrame(f); return document.getElementById('stage').toDataURL('image/jpeg', %d); }"""
                % args.quality, f)
            b = base64.b64decode(data.split(",", 1)[1])
            path = os.path.join(args.out, "f_%06d.jpg" % f)
            with open(path, "wb") as fh:
                fh.write(b)
            if i % 50 == 0:
                el = time.time() - t0
                print(f"  frame {f} ({i+1}/{len(frames)})  {el:.1f}s  {el/(i+1):.3f}s/frame", flush=True)
        if errors:
            print("PAGE ERRORS:", errors[:5], file=sys.stderr)
        browser.close()
    print("done", len(frames), "frames in", round(time.time() - t0, 1), "s")


if __name__ == "__main__":
    main()
