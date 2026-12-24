# -*- coding: utf-8 -*-
"""把 flags/ 下的真实国旗图片打包成 data URL，写入 engine/flags.js。

这样做的原因：file:// 下直接加载图片会污染 canvas，导致无法导出帧。
"""
import base64
import io
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
FLAGS = os.path.abspath(os.path.join(HERE, "..", "engine", "flags"))
OUT = os.path.abspath(os.path.join(HERE, "..", "engine", "flags.js"))

MIME = {".png": "image/png", ".svg": "image/svg+xml", ".jpg": "image/jpeg"}
data = {}
for f in sorted(os.listdir(FLAGS)):
    ext = os.path.splitext(f)[1].lower()
    if ext not in MIME:
        continue
    key = os.path.splitext(f)[0]
    if key == "ussr":
        key = "su"
    raw = open(os.path.join(FLAGS, f), "rb").read()
    data[key] = "data:%s;base64,%s" % (MIME[ext], base64.b64encode(raw).decode("ascii"))

with io.open(OUT, "w", encoding="utf-8") as fh:
    fh.write("window.FLAG_DATA=%s;\n" % json.dumps(data, ensure_ascii=False))

print("wrote", OUT, round(os.path.getsize(OUT) / 1024, 1), "KB", "keys:", sorted(data.keys()))
