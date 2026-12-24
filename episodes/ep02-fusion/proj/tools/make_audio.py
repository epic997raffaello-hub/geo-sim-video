# -*- coding: utf-8 -*-
"""合成推演视频的 BGM 与音效（无旁白）· 画面网格驱动版。

核心原则：音乐完全跟着画面走。
  画面时间线已经量化到音乐网格（卡片 = 小节线，爆炸 = 16 分音符），
  本脚本读取同一份网格，把所有音乐事件放在同样的位置上：
    - 每个卡片入场 = 小节重拍（定音鼓 + 低频冲击 + 和弦切分）
    - 每个爆炸 = 16 分音符重音（定音鼓 + 噪声冲击）
    - 每个国家镜头 = 一小节一个和弦 + 一次重击
    - 倒计时段 = 加速的滴答 + 上升音
  同时控制同时发声的节奏层数量，避免"乱"。
输出：build/audio.wav（48kHz 立体声）
"""
import json
import math
import os
import sys
import wave

import numpy as np
from scipy.signal import butter, sosfilt
from scipy.ndimage import maximum_filter1d, uniform_filter1d

HERE = os.path.dirname(os.path.abspath(__file__))
BUILD = os.path.abspath(os.path.join(HERE, "..", "build"))
TLJ = os.path.join(BUILD, "timeline.json")
OUT = os.path.join(BUILD, "audio.wav")

SR = 48000
TL = json.load(open(TLJ, encoding="utf-8"))["TL"]
DUR = TL["duration"]
N = int(DUR * SR)
rng = np.random.default_rng(1969)

L = np.zeros(N, dtype=np.float64)      # bed：音乐
R = np.zeros(N, dtype=np.float64)
Lf = np.zeros(N, dtype=np.float64)     # fx：画面同步重音与音效（不参与抽吸）
Rf = np.zeros(N, dtype=np.float64)
BUS = ["bed"]


# ------------------------------------------------------------------ 基础
def place(sig, t, gain=1.0, pan=0.0):
    i0 = int(t * SR)
    if i0 >= N:
        return
    if i0 < 0:
        sig = sig[-i0:]
        i0 = 0
    n = min(len(sig), N - i0)
    gl = gain * np.cos((pan + 1) * np.pi / 4)
    gr = gain * np.sin((pan + 1) * np.pi / 4)
    if BUS[0] == "fx":
        Lf[i0:i0 + n] += sig[:n] * gl
        Rf[i0:i0 + n] += sig[:n] * gr
    else:
        L[i0:i0 + n] += sig[:n] * gl
        R[i0:i0 + n] += sig[:n] * gr


def add_at(out, sig, i0, gain=1.0):
    n = min(len(sig), len(out) - i0)
    if n > 0:
        out[i0:i0 + n] += sig[:n] * gain


def tgrid(dur):
    return np.arange(int(dur * SR)) / SR


def env_ad(dur, a=0.01, d=None, curve=3.0):
    t = tgrid(dur)
    e = np.minimum(t / max(a, 1e-4), 1.0)
    if d is None:
        d = dur
    e *= np.exp(-np.maximum(t - a, 0) * curve / max(d, 1e-4))
    return e


def env_swell(dur, fin=0.4, fout=0.4):
    t = tgrid(dur)
    e = np.ones_like(t)
    if fin > 0:
        e *= np.clip(t / (fin * dur), 0, 1) ** 1.5
    if fout > 0:
        e *= np.clip((dur - t) / (fout * dur), 0, 1) ** 1.5
    return e


def filt(sig, kind, fc, order=2):
    sos = butter(order, np.array(fc) / (SR / 2), btype=kind, output="sos")
    return sosfilt(sos, sig)


def noise(dur):
    return rng.standard_normal(int(dur * SR))


def sine(freq, dur, phase=0.0):
    t = tgrid(dur)
    return np.sin(2 * np.pi * freq * t + phase)


def sweep(f0, f1, dur, curve=1.0):
    t = tgrid(dur)
    k = (t / dur) ** curve
    f = f0 + (f1 - f0) * k
    ph = 2 * np.pi * np.cumsum(f) / SR
    return np.sin(ph)


def soft_saw(freq, dur, harm=8):
    t = tgrid(dur)
    out = np.zeros_like(t)
    for h in range(1, harm + 1):
        out += np.sin(2 * np.pi * freq * h * t) / h
    return out * 0.6


def midi2f(m):
    return 440.0 * 2 ** ((m - 69) / 12.0)


# ------------------------------------------------------------------ 乐器
def string_note(midi, dur, attack=0.14, release=0.3, vib=0.006, bright=1.0, detune=0.004, harm=9):
    f = midi2f(midi)
    t = tgrid(dur)
    out = np.zeros_like(t)
    vibr = 1 + vib * np.sin(2 * np.pi * 5.6 * t) * np.clip((t - 0.15) / 0.4, 0, 1)
    for d in (-detune, 0.0, detune):
        ph = 2 * np.pi * np.cumsum(f * (1 + d) * vibr) / SR
        for h in range(1, harm + 1):
            if f * h > 6500:
                break
            out += np.sin(ph * h) / h
    out *= 0.30
    out *= np.minimum(t / max(attack, 1e-3), 1.0) * np.clip((dur - t) / max(release, 1e-3), 0, 1)
    return filt(out, "low", 6500 * bright, 2)


def spiccato(midi, dur=0.16, bright=1.3):
    f = midi2f(midi)
    t = tgrid(dur)
    out = np.zeros_like(t)
    for d in (-0.003, 0.003):
        ph = 2 * np.pi * f * (1 + d) * t
        for h in range(1, 8):
            if f * h > 7000:
                break
            out += np.sin(ph * h) / h
    out *= 0.4
    out *= np.minimum(t / 0.006, 1.0) * np.exp(-t * 22)
    return filt(out, "low", 4200 * bright, 2)


def stab(midis, dur=0.5):
    """和弦切分：短促的弦乐齐奏"""
    out = np.zeros(int(dur * SR))
    for m in midis:
        out += spiccato(m, dur, 1.0)
    return out / max(1, len(midis))


def sub_bass(midi, dur):
    f = midi2f(midi)
    t = tgrid(dur)
    s = np.sin(2 * np.pi * f * t) + 0.35 * np.sin(2 * np.pi * f * 2 * t)
    return s * env_swell(dur, 0.06, 0.10)


def timpani(midi=38, dur=1.1):
    f = midi2f(midi)
    t = tgrid(dur)
    s = np.sin(2 * np.pi * f * t) * np.exp(-t * 4.5)
    s += 0.5 * np.sin(2 * np.pi * f * 1.5 * t) * np.exp(-t * 7)
    s += filt(noise(dur), "low", 300, 2) * np.exp(-t * 18) * 0.6
    return s


def taiko(midi=45, dur=0.5):
    """战争段爆炸重音用的定音鼓击打"""
    f = midi2f(midi)
    t = tgrid(dur)
    s = sweep(f * 1.6, f * 0.8, dur, 0.5) * np.exp(-t * 9)
    s += filt(noise(dur), "band", [200, 1800], 2) * np.exp(-t * 26) * 0.5
    return s


def hat(dur=0.045, fc=7000, accent=1.0):
    n = filt(noise(dur), "high", fc, 2)
    return n * np.exp(-tgrid(dur) * 120) * accent


def kick(dur=0.26, f0=125, f1=40):
    t = tgrid(dur)
    f = f1 + (f0 - f1) * np.exp(-t * 28)
    ph = 2 * np.pi * np.cumsum(f) / SR
    return np.sin(ph) * np.exp(-t * 13)


def snare(dur=0.14):
    t = tgrid(dur)
    n = filt(noise(dur), "band", [900, 5200], 2) * np.exp(-t * 34)
    tone = np.sin(2 * np.pi * 190 * t) * np.exp(-t * 40) * 0.6
    return n * 0.9 + tone


def tick(freq=2400, dur=0.03):
    return sine(freq, dur) * env_ad(dur, 0.002, dur, 6)


def blip(freq=1400, dur=0.09):
    return (sine(freq, dur) * 0.7 + sine(freq * 1.5, dur) * 0.3) * env_ad(dur, 0.004, dur, 5)


def ping(freq=1180, dur=0.9):
    t = tgrid(dur)
    s = np.sin(2 * np.pi * freq * t) * np.exp(-t * 7)
    d = int(0.22 * SR)
    out = np.zeros(len(t) + d * 2)
    out[:len(s)] += s
    out[d:d + len(s)] += s * 0.4
    out[d * 2:d * 2 + len(s)] += s * 0.18
    return out


def boom(size=1.0):
    dur = 1.5
    t = tgrid(dur)
    sub = sweep(95, 30, dur, 0.6) * np.exp(-t * 3.0)
    body = filt(noise(dur), "low", 520, 2) * np.exp(-t * 3.6) * 1.4
    crack = filt(noise(0.05), "high", 1800, 2) * np.exp(-tgrid(0.05) * 90)
    out = sub * 0.9 + body
    out[:len(crack)] += crack * 1.0
    return out * size


def whoosh(dur=0.9, f_lo=300, f_hi=3200, rise=True):
    n = noise(dur)
    t = tgrid(dur)
    k = t / dur if rise else 1 - t / dur
    out = np.zeros_like(n)
    segs = 8
    for i in range(segs):
        a, b = int(i * len(n) / segs), int((i + 1) * len(n) / segs)
        fc = f_lo + (f_hi - f_lo) * ((i + 0.5) / segs if rise else 1 - (i + 0.5) / segs)
        out[a:b] = filt(n, "band", [fc * 0.6, fc * 1.6], 2)[a:b]
    e = np.sin(np.pi * np.clip(k, 0, 1)) ** 1.2
    return out * e


def riser(dur=1.6):
    n = whoosh(dur, 200, 5200, True)
    t = tgrid(dur)
    tone = sweep(180, 900, dur, 1.6) * (t / dur) ** 2 * 0.35
    return n * 0.9 + tone


def impact(size=1.0):
    dur = 2.2
    t = tgrid(dur)
    sub = sweep(70, 26, dur, 0.5) * np.exp(-t * 2.1)
    body = filt(noise(dur), "low", 300, 2) * np.exp(-t * 2.8) * 1.3
    crack = filt(noise(0.06), "high", 1500, 2) * np.exp(-tgrid(0.06) * 80)
    out = sub * 1.0 + body
    out[:len(crack)] += crack * 0.8
    return out * size


def alarm(dur, f1=620, f2=470, step=0.3):
    t = tgrid(dur)
    sel = (np.floor(t / step) % 2).astype(bool)
    f = np.where(sel, f1, f2)
    ph = 2 * np.pi * np.cumsum(f) / SR
    s = np.sign(np.sin(ph)) * 0.4 + np.sin(ph) * 0.6
    s = filt(s, "low", 2600, 2)
    return s * env_swell(dur, 0.08, 0.15)


def gunfire(dur, rate=9.0):
    out = np.zeros(int(dur * SR))
    for _ in range(int(dur * rate)):
        t0 = rng.uniform(0, max(0.01, dur - 0.06))
        b = filt(noise(0.05), "band", [700, 3400], 2) * np.exp(-tgrid(0.05) * 60)
        add_at(out, b, int(t0 * SR), rng.uniform(0.5, 1.0))
    return out


def static(dur):
    n = filt(noise(dur), "high", 1200, 2)
    t = tgrid(dur)
    am = 0.6 + 0.4 * np.sign(np.sin(2 * np.pi * 31 * t))
    return n * am * env_swell(dur, 0.05, 0.2)


def wind(dur):
    n = filt(noise(dur), "band", [180, 900], 2)
    t = tgrid(dur)
    lfo = 0.55 + 0.45 * np.sin(2 * np.pi * 0.11 * t + 1.0) * np.sin(2 * np.pi * 0.047 * t)
    return n * lfo


def geiger(dur, rate=18.0):
    out = np.zeros(int(dur * SR))
    for _ in range(rng.poisson(rate * dur)):
        t0 = rng.uniform(0, max(0.01, dur - 0.01))
        c = filt(noise(0.006), "high", 3000, 2) * np.exp(-tgrid(0.006) * 400)
        add_at(out, c, int(t0 * SR), rng.uniform(0.4, 1.0))
    return out


def counter(dur=2.0):
    out = np.zeros(int(dur * SR))
    t = 0.0
    while t < dur:
        k = t / dur
        c = tick(1500 + 1800 * k, 0.022)
        add_at(out, c, int(t * SR), 0.5 + 0.5 * k)
        t += 0.03 + 0.045 * k
    return out


def piano(freq, dur=3.2):
    t = tgrid(dur)
    s = np.sin(2 * np.pi * freq * t) + 0.4 * np.sin(2 * np.pi * freq * 2 * t) * np.exp(-t * 3) \
        + 0.15 * np.sin(2 * np.pi * freq * 3 * t) * np.exp(-t * 6)
    return s * np.exp(-t * 1.6) * np.minimum(t / 0.008, 1)


def drone(dur, f=55.0):
    t = tgrid(dur)
    s = np.sin(2 * np.pi * f * t) + 0.5 * np.sin(2 * np.pi * f * 1.5 * t + 1.0) \
        + 0.35 * np.sin(2 * np.pi * f * 2 * t + 2.0)
    return s * env_swell(dur, 0.15, 0.2)


# ------------------------------------------------------------------ 和声
CHORDS = {
    "Dm": [38, 50, 53, 57, 62],
    "Bb": [34, 46, 50, 53, 58],
    "Gm": [31, 43, 46, 50, 55],
    "A":  [33, 45, 49, 52, 57],
    "F":  [29, 41, 45, 48, 53],
    "C":  [36, 48, 52, 55, 60],
    "D":  [38, 50, 54, 57, 62],
    "G":  [31, 43, 47, 50, 55],
    "Asus": [33, 45, 50, 52, 57],
}
THEME = {
    "Dm": [(0, 2, 74), (2, 1, 77), (3, 1, 76)],
    "Bb": [(0, 2, 74), (2, 2, 70)],
    "Gm": [(0, 1, 67), (1, 1, 70), (2, 2, 74)],
    "A":  [(0, 2, 73), (2, 2, 76)],
    "F":  [(0, 2, 72), (2, 1, 69), (3, 1, 72)],
    "C":  [(0, 2, 76), (2, 2, 72)],
    "D":  [(0, 2, 74), (2, 1, 78), (3, 1, 76)],
    "G":  [(0, 2, 71), (2, 2, 74)],
    "Asus": [(0, 2, 74), (2, 2, 76)],
}
# 各风格的和弦循环（每小节一个和弦）
PROG = {
    "intro": ["Dm", "Bb", "Gm", "A"],
    "build": ["Dm", "Bb", "Gm", "A"],
    "us": ["Bb", "C", "Bb", "C"],
    "breath": ["Dm", "Dm", "Bb", "A"],
    "actors": ["Dm", "Bb", "Gm", "A", "F", "C"],
    "countdown": ["Asus", "Asus"],
    "war": ["Dm", "Bb", "Gm", "A"],
    "after": ["Dm", "Gm", "Bb", "A"],
    "real": ["D", "G", "A", "D"],
    "tribute": ["Bb", "F", "C", "D"],
    "refs": ["D", "G", "D", "D"],
}
# 各风格的鼓组密度：kick/snare/hat 的细分
STYLE = {
    "intro":     dict(kick=[0, 8], snare=[], hat=2, hat_gain=0.30, bass=2, spic=0, trem=0.0, mel=1),
    "build":     dict(kick=[0, 8], snare=[4, 12], hat=2, hat_gain=0.42, bass=2, spic=2, trem=0.0, mel=1),
    "us":        dict(kick=[0, 8], snare=[4, 12], hat=2, hat_gain=0.38, bass=2, spic=0, trem=0.0, mel=1),
    "breath":    dict(kick=[0], snare=[], hat=2, hat_gain=0.26, bass=0, spic=0, trem=0.0, mel=0),
    "actors":    dict(kick=[0, 4, 8, 12], snare=[4, 12], hat=2, hat_gain=0.44, bass=2, spic=2, trem=0.0, mel=1),
    "countdown": dict(kick=[0, 4, 8, 12], snare=[], hat=4, hat_gain=0.40, bass=4, spic=0, trem=0.5, mel=0),
    "war":       dict(kick=[0, 4, 8, 12], snare=[4, 12], hat=4, hat_gain=0.52, bass=2, spic=4, trem=0.8, mel=1),
    "after":     dict(kick=[0], snare=[8], hat=2, hat_gain=0.34, bass=0, spic=0, trem=0.3, mel=0),
    "real":      dict(kick=[0], snare=[], hat=2, hat_gain=0.22, bass=0, spic=0, trem=0.0, mel=1),
    "tribute":   dict(kick=[0], snare=[], hat=2, hat_gain=0.20, bass=0, spic=0, trem=0.0, mel=1),
    "refs":      dict(kick=[0], snare=[], hat=2, hat_gain=0.16, bass=0, spic=0, trem=0.0, mel=0),
}
INTEN = {"intro": 0.70, "build": 0.85, "us": 0.80, "breath": 0.60, "actors": 0.95,
         "countdown": 0.85, "war": 1.00, "after": 0.75, "real": 0.55,
         "tribute": 0.62, "refs": 0.50}

# 卡片入场时刻（用于重拍）
CARD_T = sorted(set(round(c["t0"], 3) for c in TL["cards"]
                    if c["kind"] in ("title", "chapter", "number", "compare", "note",
                                     "verify", "assess", "quote", "maintitle",
                                     "versus", "numbers", "ledger")))
ACTOR_T = [a["t0"] for a in TL.get("actors", [])]


def on_grid(t, step, tol=0.02):
    """判断 t 是否落在网格上"""
    k = round((t) / step)
    return abs(t - k * step) < tol


# ------------------------------------------------------------------ 编曲
def arrange():
    for sec in TL["music"]["sections"]:
        t0, t1, bpm, style = sec["t0"], sec["t1"], sec["bpm"], sec["style"]
        st = STYLE[style]
        inten = INTEN[style]
        beat = 60.0 / bpm
        bar = beat * 4
        step = beat / 4.0
        prog = PROG[style]
        n_bars = int(np.ceil((t1 - t0) / bar - 1e-6))

        for b in range(n_bars):
            tb = t0 + b * bar
            if tb >= t1 - 1e-6:
                break
            chord = prog[b % len(prog)]
            tones = CHORDS[chord]
            dur = min(bar, t1 - tb)
            if dur <= 0.05:
                continue

            # ---- 低音弦乐（持续根音）
            place(string_note(tones[0] + 12, dur, attack=0.10, bright=0.7), tb, 0.08 * inten, -0.1)
            # ---- 中音弦乐（和弦内音）
            for j, m in enumerate(tones[1:4]):
                s = string_note(m, dur, attack=0.08, vib=0.004, bright=0.9)
                if st["trem"] > 0:
                    t = tgrid(dur)
                    gate = 0.5 + 0.5 * np.sign(np.sin(2 * np.pi * (60.0 / bpm * 2) * t))
                    gate = uniform_filter1d(gate, size=int(0.012 * SR))
                    s = s * ((1 - st["trem"]) + st["trem"] * gate)
                place(s, tb, 0.16 * inten, -0.35 + j * 0.35)
            # ---- 高音弦乐（旋律线）
            if st["mel"] and chord in THEME:
                for (pos, ln, m) in THEME[chord]:
                    tm = tb + pos * beat
                    if tm >= t1:
                        continue
                    dn = min(ln * beat, t1 - tm)
                    place(string_note(m + (12 if style == "war" else 0), dn, attack=0.07, vib=0.008, bright=1.15),
                          tm, 0.28 * inten, 0.15)
            # ---- 跳弓琶音（8 分或 16 分，密度随风格）
            if st["spic"]:
                arp = [tones[1], tones[2], tones[3], tones[4], tones[3], tones[2], tones[1], tones[2]]
                nsteps = int(dur / step)
                for i in range(nsteps):
                    if st["spic"] == 2 and i % 2 == 1:
                        continue
                    ts = tb + i * step
                    if ts >= t1:
                        break
                    place(spiccato(arp[i % len(arp)] + 12, 0.15, 1.3), ts,
                          0.16 * inten * (1.0 if i % 4 == 0 else 0.72), 0.3 if i % 2 == 0 else -0.3)
            # ---- 鼓组
            nsteps = int(dur / step)
            for i in range(nsteps):
                ts = tb + i * step
                if ts >= t1:
                    break
                pos = i % 16
                if pos in st["kick"]:
                    place(kick(0.24, 125, 40), ts, 0.34 * inten)
                if pos in st["snare"]:
                    place(snare(), ts, 0.34 * inten, 0.1)
                # hat：2 = 8 分音符，4 = 16 分音符
                if st["hat"] == 2 and pos % 2 == 1:
                    continue
                acc = 1.0 if pos % 4 == 0 else (0.66 if pos % 2 == 0 else 0.44)
                place(hat(0.042, 7200, acc), ts, st["hat_gain"] * inten, 0.25 if i % 2 == 0 else -0.25)
                # 低音
                if st["bass"] and (pos % (16 // st["bass"]) == 0):
                    m = tones[0] + 12
                    s = soft_saw(midi2f(m), step * 1.8, harm=9) * env_ad(step * 1.8, 0.004, step * 1.8, 4)
                    place(filt(s, "low", 1900, 2), ts, 0.09 * inten)
            # ---- 超低音
            place(sub_bass(tones[0] if tones[0] >= 36 else tones[0] + 12, dur), tb, 0.34 * inten)


arrange()

# ------------------------------------------------------------------ 画面同步重音
BUS[0] = "fx"
# 卡片入场 = 小节重拍
for tc in CARD_T:
    is_big = any(abs(tc - c["t0"]) < 0.01 and c["kind"] in ("chapter", "number", "maintitle", "quote")
                 for c in TL["cards"])
    place(timpani(38, 1.2), tc, 0.56 if is_big else 0.40, -0.15)
    place(impact(0.9 if is_big else 0.6), tc, 0.66 if is_big else 0.40)
    place(filt(noise(0.06), "high", 2600, 2) * np.exp(-tgrid(0.06) * 60), tc, 0.22, 0.1)
    # 和弦切分：让重拍有"落点"
    sec = next((s for s in TL["music"]["sections"] if s["t0"] <= tc < s["t1"]), None)
    if sec:
        bpm = sec["bpm"]
        bar = 4 * 60 / bpm
        b = int(round((tc - sec["t0"]) / bar))
        chord = PROG[sec["style"]][b % len(PROG[sec["style"]])]
        place(stab(CHORDS[chord][1:5], 0.5), tc, 0.30, 0.1)

# 各国立场：每小节一次重击 + 和弦切换；镜头落位在第 2 拍，再补一次落位重击
for i, ta in enumerate(ACTOR_T):
    place(timpani(36 + (i % 3) * 2, 1.0), ta, 0.40, -0.2)
    place(impact(0.7), ta, 0.42)
    place(whoosh(0.55, 400, 3600, True), ta - 0.05, 0.30)
    place(impact(0.6), ta + 0.5, 0.42)
    place(stab(CHORDS["Dm"][1:4], 0.4), ta + 0.5, 0.24, 0.1)

# 美国视角：镜头推近到位时的重击
_us = next((s for s in TL["music"]["sections"] if s["style"] == "us"), None)
if _us:
    place(impact(0.5), _us["t0"] + 1.0, 0.36)

# 爆炸 = 16 分音符重音
for b in TL["blasts"]:
    r = b.get("r", 1.0)
    place(taiko(43 if r < 1.2 else 38, 0.45), b["t"], 0.62 + 0.14 * r, rng.uniform(-0.4, 0.4))
    place(boom(r), b["t"], 0.44, rng.uniform(-0.45, 0.45))
    place(filt(noise(0.08), "high", 2200, 2) * np.exp(-tgrid(0.08) * 55), b["t"], 0.34,
          rng.uniform(-0.4, 0.4))

# 倒计时：加速滴答 + 上升音（条目为 [t0, t1, 模拟起点秒数?, 标题?]）
cd = TL["fx"].get("countdown", [])
for cd_item in cd:
    c0, c1 = cd_item[0], cd_item[1]
    n = 16
    for i in range(n):
        k = i / (n - 1)
        t = c0 + (c1 - c0) * (k ** 0.7)
        place(tick(1800 + 2200 * k, 0.03), t, 0.20 + 0.16 * k, 0.0)
    place(riser(c1 - c0), c0, 0.55)
    place(alarm(c1 - c0 - 0.4), c0 + 0.2, 0.16)

# ------------------------------------------------------------------ 片头
BUS[0] = "bed"
place(drone(5.2, 55.0), 0.0, 0.24)
place(string_note(38, 4.6, attack=0.6, bright=0.6), 0.2, 0.18, -0.2)
place(string_note(50, 4.6, attack=0.8, bright=0.7), 0.2, 0.14, 0.2)
place(string_note(57, 4.6, attack=1.0, bright=0.8), 0.2, 0.12, 0.0)
for i in range(7):
    place(static(0.03 + 0.05 * rng.random()), 0.05 + i * 0.12 + rng.random() * 0.05, 0.22, rng.uniform(-0.6, 0.6))
place(riser(0.9), 0.1, 0.5)

# ------------------------------------------------------------------ 事件音效
BUS[0] = "fx"
cam = TL["cam"]


def arc_shift(a, b):
    """北极方位等距投影下，镜头中心移动的弧长（度）。
    经度变化要按 (90 - 纬度) 折算：镜头在极点时转经度等于原地不动。"""
    dlon = abs(b["lon"] - a["lon"])
    dlon = min(dlon, 360.0 - dlon)
    lat = (a["lat"] + b["lat"]) / 2.0
    return (90.0 - lat) * dlon * math.pi / 180.0 + abs(b["lat"] - a["lat"])


for i in range(1, len(cam)):
    a, b = cam[i - 1], cam[i]
    span_change = abs(b["span"] - a["span"]) / max(a["span"], 1)
    if span_change > 0.25 or arc_shift(a, b) > 12:
        place(whoosh(0.7, 250, 2600), max(0, b["t"] - 0.45), 0.24, rng.uniform(-0.3, 0.3))

# 世界视图的滑动/推近（第三方视角、各国立场）：呼啸声压在镜头运动中段
for i in range(1, len(TL.get("wcam", []))):
    a, b = TL["wcam"][i - 1], TL["wcam"][i]
    span_change = abs(b["span"] - a["span"]) / max(a["span"], 1)
    if span_change > 0.25 or arc_shift(a, b) > 12:
        d = min(1.3, max(0.5, b["t"] - a["t"] + 0.25))
        place(whoosh(d, 220, 3000), max(0, a["t"] - 0.1), 0.22, rng.uniform(-0.3, 0.3))

for c in TL["cards"]:
    if c["kind"] in ("title", "note", "verify", "assess"):
        place(blip(950, 0.08), c["t0"], 0.18)
    if c["kind"] == "compare":
        place(counter(2.0), c["t0"] + 0.1, 0.22)
    if c["kind"] == "number":
        place(counter(2.0), c["t0"] + 0.1, 0.22)
    if c["kind"] == "quote":
        place(piano(293.66, 4.6), c["t0"] + 0.1, 0.34, -0.1)
        place(piano(440.0, 4.6), c["t0"] + 0.45, 0.22, 0.1)
        place(drone(c["t1"] - c["t0"] + 1.0, 55.0), c["t0"], 0.14)
    if c["kind"] in ("real", "branches"):
        for i, it in enumerate(c["items"]):
            place(blip(1100 + i * 60, 0.1), c["t0"] + i * (c["t1"] - c["t0"]) / len(c["items"]), 0.20)
    if c["kind"] == "end":
        place(piano(146.83, 3.0), c["t0"] + 0.2, 0.3)
    if c["kind"] == "versus":
        place(impact(0.72), c["t0"], 0.44)
        place(taiko(43, 0.38), c["t0"], 0.30, -0.2)
        place(impact(0.62), c["t0"] + 0.20, 0.38, 0.2)
        place(blip(880, 0.10), c["t0"] + 0.42, 0.20)
    if c["kind"] == "numbers":
        for i in range(len(c.get("items", []))):
            place(blip(1000 + i * 130, 0.10), c["t0"] + 0.26 + i * 0.55, 0.22)

prev = 5
for h in TL["hud"]:
    if h["level"] < prev:
        place(blip(1500, 0.12), h["t"], 0.24)
        place(blip(1000, 0.16), h["t"] + 0.14, 0.24)
    prev = h["level"]

for e in TL["log"]:
    place(tick(3200, 0.018), e["t"], 0.08, 0.5)

for t0, t1, key in TL["fx"]["clashes"]:
    place(gunfire(t1 - t0 - 0.5, 8.0), t0 + 0.2, 0.24, rng.uniform(-0.2, 0.2))

for t0, t1, key in TL["fx"]["radars"]:
    place(ping(1180), t0, 0.22, rng.uniform(-0.4, 0.4))
    place(ping(1180), t0 + 1.2, 0.16, rng.uniform(-0.4, 0.4))
    place(ping(1180), t0 + 2.4, 0.12, rng.uniform(-0.4, 0.4))

for a in TL["arcs"]:
    if a["kind"] == "missile":
        place(whoosh(min(1.6, a["dur"] * 0.7), 400, 4200, True), a["t0"], 0.16, rng.uniform(-0.5, 0.5))
    elif a["kind"] == "bomber":
        d = a["dur"]
        s = soft_saw(92, d, harm=8) * (0.7 + 0.3 * np.sin(2 * np.pi * 11 * tgrid(d)))
        place(filt(s, "low", 700, 2) * env_swell(d, 0.2, 0.2), a["t0"], 0.12, rng.uniform(-0.5, 0.5))
    elif a["kind"] == "cable":
        for i in range(9):
            place(tick(3000, 0.02), a["t0"] + 0.2 + i * 0.3, 0.14, -0.5)

for f in TL["fx"]["flashes"]:
    ft, d, peak, kind = f[0], f[1], f[2], (f[3] if len(f) > 3 else "white")
    if peak >= 0.25:
        place(filt(noise(d), "high", 2500, 2) * env_ad(d, 0.002, d, 5), ft, 0.12)

for t0, t1 in TL["fx"]["glitch"]:
    place(static(t1 - t0), t0, 0.30)
    place(sweep(320, 90, t1 - t0, 1.0) * env_swell(t1 - t0, 0.1, 0.3), t0, 0.20)

for a in TL["arrows"]:
    place(drone(a["dur"] + 1.0, 48.0), a["t0"], 0.22)

ash = TL["fx"]["ash"]
_on = [t for t, v in ash if v > 0]
if _on:
    t_on, t_off = _on[0], _on[-1]
    place(wind(t_off - t_on), t_on, 0.15)
    place(geiger(t_off - t_on, 18), t_on, 0.13)

# ------------------------------------------------------------------ 母带
bed = np.stack([filt(L, "high", 24, 2), filt(R, "high", 24, 2)], axis=1)
fx = np.stack([filt(Lf, "high", 24, 2), filt(Rf, "high", 24, 2)], axis=1)

fade = np.ones(N)
k = int(2.2 * SR)
fade[-k:] = np.linspace(1, 0, k) ** 1.5
bed *= fade[:, None]
fx *= fade[:, None]

TARGET_PEAK = 0.70
PRE = 2.1
bed *= PRE
fx *= PRE

# 段落响度自动化（跟随画面情绪）
secs = TL["music"]["sections"]
auto_pts = [(0.0, 0.90)]
for s in secs:
    auto_pts.append((s["t0"], {"intro": 0.70, "build": 0.82, "us": 0.78, "breath": 0.62,
                              "actors": 0.92, "countdown": 0.85, "war": 1.00,
                              "after": 0.70, "real": 0.52,
                              "tribute": 0.58, "refs": 0.46}[s["style"]]))
auto_pts.append((DUR, 0.44))
tt = np.arange(N) / SR
auto = np.interp(tt, [p[0] for p in auto_pts], [p[1] for p in auto_pts])
auto = uniform_filter1d(auto, size=int(0.5 * SR))
bed *= auto[:, None]
fx *= auto[:, None]

# 卡片入场"抽吸"：只压低音乐总线，重音与音效保持原电平
duck = np.ones(N)
for c in TL["cards"]:
    i0 = int(c["t0"] * SR)
    if i0 >= N:
        continue
    depth = 0.70 if c["kind"] in ("chapter", "number", "maintitle", "quote", "versus") else 0.34
    n = min(N - i0, int(0.6 * SR))
    tloc = np.arange(n) / SR
    duck[i0:i0 + n] *= 1 - depth * np.exp(-tloc / 0.26)
bed *= duck[:, None]

mix = bed + fx

# 调试/校验用：导出母带前的重音总线，检查重音是否落在画面事件时刻
if os.environ.get("DUMP_FX"):
    with wave.open(os.path.join(BUILD, "fx_bus.wav"), "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes((np.clip(fx, -1, 1) * 32767).astype("<i2").tobytes())
    print("dumped fx bus ->", os.path.join(BUILD, "fx_bus.wav"))

env = np.max(np.abs(mix), axis=1)
env = maximum_filter1d(env, size=int(0.005 * SR))
env = uniform_filter1d(env, size=int(0.010 * SR))
env = np.maximum(env, 1e-6)
gain = np.minimum(1.0, TARGET_PEAK / env)
gain = uniform_filter1d(gain, size=int(0.016 * SR))
mix = mix * gain[:, None]
mix = np.tanh(mix / TARGET_PEAK * 0.98) * TARGET_PEAK
mix = np.clip(mix, -0.80, 0.80)

for s in secs:
    seg = mix[int(s["t0"] * SR):int(s["t1"] * SR)]
    r = np.sqrt(np.mean(seg ** 2))
    print(f"  {s['style']:10s} {s['t0']:6.1f}-{s['t1']:6.1f}s  bpm {s['bpm']:3d}  rms {20*np.log10(max(r,1e-9)):6.1f} dB")

import wave
with wave.open(OUT, "wb") as w:
    w.setnchannels(2)
    w.setsampwidth(2)
    w.setframerate(SR)
    w.writeframes((mix * 32767).astype("<i2").tobytes())

rms = np.sqrt(np.mean(mix ** 2))
print("wrote", OUT, "dur", round(N / SR, 2), "s  rms", round(20 * np.log10(rms), 1), "dB  peak",
      round(20 * np.log10(np.max(np.abs(mix))), 1), "dB")
