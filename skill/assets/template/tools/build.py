# -*- coding: utf-8 -*-
"""一键构建：时间线导出 -> 音频合成 -> 并行逐帧渲染 -> 封装 MP4。

用法:
  python tools/build.py [--workers 4] [--quality 92] [--keep-frames]
"""
import argparse
import os
import shutil
import subprocess
import sys
import tempfile
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, ".."))
BUILD = os.path.join(ROOT, "build")
OUTDIR = os.path.join(ROOT, "output")
FRAMES = os.environ.get("FRAMES_DIR", os.path.join(tempfile.gettempdir(), "history_sim_frames"))
FINAL = os.path.join(OUTDIR, "output.mp4")


def run(cmd, **kw):
    print(">>", " ".join(cmd) if isinstance(cmd, list) else cmd, flush=True)
    subprocess.run(cmd, check=True, **kw)


def find_ffmpeg():
    """解析 ffmpeg：FFMPEG_EXE 环境变量 → 工程 bin/ → PATH → imageio-ffmpeg 自带。"""
    cand = [os.environ.get("FFMPEG_EXE", ""),
            os.path.join(ROOT, "bin", "ffmpeg.exe"), os.path.join(ROOT, "bin", "ffmpeg"),
            shutil.which("ffmpeg") or ""]
    for c in cand:
        if c and os.path.isfile(c):
            return c
    try:
        import imageio_ffmpeg
        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:
        raise SystemExit("未找到 ffmpeg：安装 ffmpeg 加入 PATH，或 pip install imageio-ffmpeg，或设置 FFMPEG_EXE")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--workers", type=int, default=4)
    ap.add_argument("--quality", type=int, default=92)
    ap.add_argument("--keep-frames", action="store_true")
    ap.add_argument("--skip-audio", action="store_true")
    ap.add_argument("--audio", default="", help="使用指定音轨文件（跳过合成，转 48k wav）")
    ap.add_argument("--skip-render", action="store_true")
    ap.add_argument("--final", default="", help="输出文件名（默认 output.mp4）")
    ap.add_argument("--start", type=float, default=-1, help="只渲染片段：起始秒（含）")
    ap.add_argument("--end", type=float, default=-1, help="只渲染片段：结束秒（不含）")
    args = ap.parse_args()

    final = os.path.join(OUTDIR, args.final) if args.final else FINAL
    FFMPEG = find_ffmpeg()

    os.makedirs(BUILD, exist_ok=True)
    os.makedirs(OUTDIR, exist_ok=True)

    # 1) 时间线 -> JSON
    run(["node", os.path.join(HERE, "dump_timeline.js")])

    # 2) 音频
    if args.audio:
        run([FFMPEG, "-v", "error", "-y", "-i", args.audio, "-vn",
             "-af", "volume=1.5dB", "-ar", "48000", "-ac", "2",
             os.path.join(BUILD, "audio.wav")])
    elif not args.skip_audio:
        run([sys.executable, os.path.join(HERE, "make_audio.py")])

    # 3) 逐帧渲染（并行）
    if not args.skip_render:
        if os.path.isdir(FRAMES):
            shutil.rmtree(FRAMES)
        os.makedirs(FRAMES, exist_ok=True)
        import json
        tl = json.load(open(os.path.join(BUILD, "timeline.json"), encoding="utf-8"))["TL"]
        total = int(round(tl["duration"] * tl["fps"]))
        # 片段渲染：只渲 [start, end) 之间的帧（帧号仍用全局索引，便于拼装/抽帧核对）
        f_lo = 0 if args.start < 0 else int(round(args.start * tl["fps"]))
        f_hi = total if args.end < 0 else min(total, int(round(args.end * tl["fps"])))
        f_hi = max(f_lo + 1, f_hi)
        total = f_hi - f_lo
        per = (total + args.workers - 1) // args.workers
        procs = []
        t0 = time.time()
        for w in range(args.workers):
            a, b = w * per, min(total, (w + 1) * per)
            if a >= b:
                continue
            cmd = [sys.executable, os.path.join(HERE, "capture.py"),
                   "--out", FRAMES, "--start", str(a + f_lo), "--end", str(b + f_lo),
                   "--quality", str(args.quality)]
            log = open(os.path.join(BUILD, f"render_{w}.log"), "w", encoding="utf-8")
            procs.append((subprocess.Popen(cmd, stdout=log, stderr=subprocess.STDOUT), log))
        for p, log in procs:
            p.wait()
            log.close()
        n = len([f for f in os.listdir(FRAMES) if f.endswith(".jpg")])
        print(f"rendered {n}/{total} frames in {time.time()-t0:.1f}s", flush=True)
        if n != total:
            raise SystemExit("frame count mismatch")

    # 4) 封装
    fps = 30
    f_lo = 0 if args.start < 0 else int(round(args.start * fps))
    a_in = [FFMPEG, "-v", "error", "-y",
            "-framerate", str(fps), "-start_number", str(f_lo), "-i", os.path.join(FRAMES, "f_%06d.jpg")]
    if f_lo > 0:
        a_in += ["-ss", "%.4f" % (f_lo / fps)]
    a_in += ["-i", os.path.join(BUILD, "audio.wav")]
    run(a_in + [
         "-vf", "scale=in_range=full:out_range=tv:out_color_matrix=bt709,format=yuv420p",
         "-c:v", "libx264", "-preset", "slow", "-crf", "19", "-maxrate", "8M", "-bufsize", "16M",
         "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709",
         "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-af", "volume=-1.5dB",
         "-movflags", "+faststart", "-shortest", final])
    print("OK ->", final, round(os.path.getsize(final) / 1048576, 1), "MB")

    if not args.keep_frames:
        shutil.rmtree(FRAMES, ignore_errors=True)


if __name__ == "__main__":
    main()
