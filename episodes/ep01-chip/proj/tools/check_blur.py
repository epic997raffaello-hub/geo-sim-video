# -*- coding: utf-8 -*-
"""全片运动模糊审计：逐帧读取引擎的模糊状态，找出"镜头已落位却仍在模糊"的镜头。

用法:
  python tools/check_blur.py [--json build/blur.json]
"""
import argparse
import json
import os
import sys

from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
ENGINE = os.path.abspath(os.path.join(HERE, "..", "engine", "index.html"))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--json", default="")
    args = ap.parse_args()

    with sync_playwright() as p:
        launch_kwargs = {"args": ["--disable-gpu", "--force-color-profile=srgb"]}
        exe = os.environ.get("CHROME_EXE")
        if exe and os.path.exists(exe):
            launch_kwargs["executable_path"] = exe
        else:
            launch_kwargs["channel"] = "chrome"
        browser = p.chromium.launch(**launch_kwargs)
        page = browser.new_page(viewport={"width": 1920, "height": 1080}, device_scale_factor=1)
        page.goto("file:///" + ENGINE.replace("\\", "/") + "?capture=1")
        page.wait_for_function("window.READY === true", timeout=30000)
        fps = page.evaluate("window.TL.fps")
        dur = page.evaluate("window.TL.duration")
        total = int(round(dur * fps))
        data = page.evaluate(
            """(n) => { const o = []; for (let i = 0; i < n; i++) o.push(window.blurAt(i / %d)); return o; }"""
            % fps, total)
        tl = page.evaluate("window.TL")
        browser.close()

    def runs(flag):
        out, start = [], None
        for i, d in enumerate(data):
            if d[flag] and start is None:
                start = i
            elif not d[flag] and start is not None:
                out.append((start, i - 1))
                start = None
        if start is not None:
            out.append((start, total - 1))
        return out

    print("总帧数 %d（%.2fs）" % (total, dur))
    for flag, label in (("main", "主图"), ("world", "世界视图")):
        rs = runs(flag)
        print("\n%s 模糊区间 %d 段：" % (label, len(rs)))
        for a, b in rs:
            print("  %7.2f - %7.2fs  (%3d 帧)" % (a / fps, b / fps, b - a + 1))

    # 各国镜头落位窗口内不允许有模糊
    print("\n国家镜头落位窗口审计：")
    bad = 0
    shots = []
    wf = tl.get("worldFocus")
    if wf:
        shots.append(("第三方视角", wf.get("settle", wf["t0"]), wf["t1"] - 0.3))
    for a in tl["actors"]:
        shots.append((a["name"], a["t0"] + 0.55, a["t1"] - 0.2))
    for name, t0, t1 in shots:
        f0, f1 = int(round(t0 * fps)), int(round(t1 * fps))
        n = sum(1 for d in data[f0:f1 + 1] if d["world"] or d["main"])
        flag = "OK " if n == 0 else "模糊"
        if n:
            bad += 1
        print("  %-6s %6.2f-%6.2fs  %s%s" % (name, t0, t1, flag, ("  %d 帧在模糊" % n) if n else ""))
    print("\n结论：%s" % ("全部落位窗口清晰" if bad == 0 else "%d 个镜头仍有问题" % bad))

    if args.json:
        json.dump({"fps": fps, "frames": data}, open(args.json, "w"), ensure_ascii=False)
        print("wrote", args.json)
    return 0 if bad == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
