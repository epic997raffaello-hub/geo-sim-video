# -*- coding: utf-8 -*-
"""音画同步校验：画面事件时刻是否对应音频重音。

为什么不用成品音频：母带限幅很重，重音被压平，成品里测不出能量突变。
所以校验对象是母带之前的「重音总线」（build/fx_bus.wav，由
`DUMP_FX=1 python tools/make_audio.py` 导出），它只包含与画面事件同步的
重音/音效，稀疏且未被压平。

方法：对每个画面事件时刻 t，取 t 之后 0.05s 的 RMS，与 t 前后各 0.5s 内
20 个 0.05s 窗口的 RMS 中位数相比，比值 >= 1.25 视为该时刻有重音。

用法:
  DUMP_FX=1 python tools/make_audio.py && python tools/check_sync.py
"""
import json
import os
import sys
import wave

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
BUILD = os.path.abspath(os.path.join(HERE, "..", "build"))
TLJ = os.path.join(BUILD, "timeline.json")
WIN = 0.05


def load_wav(path):
    with wave.open(path, "rb") as w:
        sr = w.getframerate()
        n = w.getnframes()
        ch = w.getnchannels()
        raw = w.readframes(n)
    x = np.frombuffer(raw, dtype=np.int16).astype(np.float64) / 32768.0
    if ch > 1:
        x = x.reshape(-1, ch).mean(axis=1)
    return x, sr


def rms(x, sr, t0, t1):
    a, b = max(0, int(t0 * sr)), min(len(x), int(t1 * sr))
    if b <= a:
        return 0.0
    seg = x[a:b]
    return float(np.sqrt(np.mean(seg * seg)))


def main():
    path = sys.argv[1] if len(sys.argv) > 1 else os.path.join(BUILD, "fx_bus.wav")
    if not os.path.exists(path):
        print("缺少 %s，请先运行 DUMP_FX=1 python tools/make_audio.py" % path)
        return 2
    x, sr = load_wav(path)
    tl = json.load(open(TLJ, encoding="utf-8"))["TL"]

    events = []
    for c in tl["cards"]:
        if c["kind"] in ("title", "chapter", "note", "verify", "assess", "maintitle",
                         "real", "end", "quote", "branches"):
            events.append(("card:" + c["kind"], c["t0"]))
    for a in tl.get("actors", []):
        events.append(("actor:" + a["key"], a["t0"] + 0.5))   # 镜头落位 = 第 2 拍
    for b in tl["blasts"]:
        events.append(("blast", b["t"]))
    events.sort(key=lambda e: e[1])

    rows = []
    for name, t in events:
        if t < 0.6 or t > tl["duration"] - 0.6:
            continue
        e = rms(x, sr, t, t + WIN)
        ctx = [rms(x, sr, t - 0.5 + i * 0.05, t - 0.5 + (i + 1) * 0.05) for i in range(20)]
        base = float(np.median(ctx))
        ratio = e / base if base > 1e-9 else 99.0
        rows.append((name, t, ratio, ratio >= 1.25))

    total = len(rows)
    ok = sum(1 for r in rows if r[3])
    print("重音总线: %s  时长 %.2fs  事件 %d" % (os.path.basename(path), len(x) / sr, total))
    print("重音命中 %d/%d = %.1f%%" % (ok, total, 100.0 * ok / max(1, total)))
    for group in ("card", "actor", "blast"):
        g = [r for r in rows if r[0].startswith(group)]
        if g:
            gk = sum(1 for r in g if r[3])
            print("  %-6s %d/%d  中位比值 %.2f" % (group, gk, len(g),
                                              float(np.median([r[2] for r in g]))))
    bad = [r for r in rows if not r[3]]
    if bad:
        print("未达阈值的事件：")
        for name, t, ratio, _ in bad[:40]:
            print("  %-18s t=%7.2f  ratio=%.2f" % (name, t, ratio))
    return 0 if ok / max(1, total) >= 0.8 else 1


if __name__ == "__main__":
    sys.exit(main())
