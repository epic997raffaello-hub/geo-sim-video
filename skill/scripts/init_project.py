# -*- coding: utf-8 -*-
"""把 geo-sim-video 模板复制成一个新的推演视频工程，并检查运行依赖。

用法:
  python init_project.py <工程目录> [--force]
  python init_project.py D:/work/ep02_chip --force

模板自带完整可运行的示例（EP01 芯片突围：等距圆柱投影 + 6 阵营 + 对白 + 对撞/数字/账本卡）。
"""
import argparse
import importlib.util
import os
import shutil
import sys
from pathlib import Path

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

SKILL_DIR = Path(__file__).resolve().parent.parent
TEMPLATE = SKILL_DIR / "assets" / "template"


def check_python_deps():
    need = {"playwright": "playwright", "PIL": "Pillow", "numpy": "numpy", "scipy": "scipy"}
    miss = [pkg for mod, pkg in need.items() if importlib.util.find_spec(mod) is None]
    if miss:
        print("[依赖] 缺少 Python 包:", " ".join(miss))
        print("       安装: pip install %s -i https://mirrors.aliyun.com/pypi/simple/" % " ".join(miss))
        return False
    print("[依赖] Python 包 OK (playwright / Pillow / numpy / scipy)")
    return True


def check_ffmpeg():
    cand = [os.environ.get("FFMPEG_EXE", ""), shutil.which("ffmpeg") or ""]
    for c in cand:
        if c and os.path.isfile(c):
            print("[依赖] ffmpeg OK:", c)
            return True
    try:
        import imageio_ffmpeg
        print("[依赖] ffmpeg OK (imageio-ffmpeg):", imageio_ffmpeg.get_ffmpeg_exe())
        return True
    except Exception:
        print("[依赖] 未找到 ffmpeg：安装 ffmpeg 加入 PATH，或 pip install imageio-ffmpeg，或设置 FFMPEG_EXE")
        return False


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("dest", help="新工程目录")
    ap.add_argument("--force", action="store_true", help="目标目录已存在时覆盖 engine/ 与 tools/")
    args = ap.parse_args()

    if not TEMPLATE.is_dir():
        raise SystemExit("模板目录不存在: %s" % TEMPLATE)

    dest = Path(args.dest).resolve()
    if dest.exists() and any(dest.iterdir()) and not args.force:
        raise SystemExit("目标目录非空: %s（加 --force 覆盖 engine/ 与 tools/）" % dest)

    for sub in ("engine", "tools"):
        src, dst = TEMPLATE / sub, dest / sub
        if dst.exists():
            shutil.rmtree(dst)
        shutil.copytree(src, dst)
    (dest / "build").mkdir(parents=True, exist_ok=True)
    (dest / "output").mkdir(parents=True, exist_ok=True)

    ok_py = check_python_deps()
    ok_ff = check_ffmpeg()

    print("\n工程已创建:", dest)
    print("  engine/  渲染页（engine.js 绘制引擎 + timeline.js 剧本时间线 + places.js 地点表 + data/ 地理数据）")
    print("  tools/   数据下载/处理、抽帧、拼图、音频、一键渲染")
    print("  build/   中间产物    output/  成片")
    print("\n下一步（在工程目录下）:")
    print("  node tools/dump_timeline.js")
    print("  python tools/capture.py --out build/chk --times \"10,60,150\" --quality 88")
    print("  python tools/sheet.py build/chk build/chk.jpg")
    print("  python tools/build.py --workers 4 --quality 90 --final \"EP02.mp4\"")
    if not (ok_py and ok_ff):
        print("\n[!] 有依赖未就绪，先按上面提示安装再跑。")


if __name__ == "__main__":
    main()
