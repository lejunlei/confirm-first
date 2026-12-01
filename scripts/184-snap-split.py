# 按台词预期位置吸附切分：用词数估每段时长，把每个预期边界吸到最近的真实停顿上
# 用法：python scripts/184-snap-split.py <wav> <vo.txt>
import os
import re
import sys
import json
import subprocess

FFMPEG = r"D:\vocaliod\bin\ffmpeg.exe"
OUT = r"D:\2026\11\window\data\vo\segs13"
WPM = 142.0          # 句内语速（实测）
MIN_PAUSE = 0.45     # 候选停顿下限
SNAP_WIN = 6.0       # 吸附窗口（秒）


def probe_dur(path):
    r = subprocess.run([r"D:\GPT-SoVITS-v2proplus\runtime\ffprobe.exe", "-v", "error",
                        "-show_entries", "format=duration", "-of", "default=nk=1:nw=1", path],
                       capture_output=True, text=True)
    return float(r.stdout.strip())


def detect_silences(wav, noise="-25dB", dur=0.25):
    r = subprocess.run([FFMPEG, "-hide_banner", "-i", wav, "-af", f"silencedetect=noise={noise}:d={dur}",
                        "-f", "null", "NUL"], capture_output=True, text=True, errors="ignore")
    starts, ends = [], []
    for line in r.stderr.splitlines():
        if "silence_start:" in line:
            starts.append(float(line.split("silence_start:")[1].split()[0]))
        elif "silence_end:" in line:
            ends.append(float(line.split("silence_end:")[1].split()[0]))
    return list(zip(starts, ends))


def main():
    wav, vo = sys.argv[1], sys.argv[2]
    total = probe_dur(wav)

    paras = [p.strip() for p in re.split(r"\n\s*\n", open(vo, encoding="utf-8").read()) if p.strip()]
    words = [len(re.findall(r"[A-Za-z']+", p)) for p in paras]
    speech = [w / WPM * 60.0 for w in words]
    print(f"台词 {len(paras)} 段 · {sum(words)} 词 · 按 {WPM:.0f} 词/分估需 {sum(speech):.1f}s，录音 {total:.1f}s")

    sil = detect_silences(wav)
    pauses = [(s, e, e - s) for s, e in sil if (e - s) >= MIN_PAUSE]
    print(f"检出 ≥{MIN_PAUSE}s 的停顿 {len(pauses)} 处")

    # 预期边界（累计口播时间），按录音总长做比例缩放
    cum, acc = [], 0.0
    for d in speech[:-1]:
        acc += d
        cum.append(acc)
    scale = (total - 4.0) / max(acc, 1e-6)      # 预留首尾
    exp = [c * scale for c in cum]

    centers = [(s + e) / 2 for s, e, _ in pauses]
    cuts, used = [], set()
    for x in exp:
        best, bi = None, None
        for i, c in enumerate(centers):
            if i in used:
                continue
            d = abs(c - x)
            if d <= SNAP_WIN and (best is None or d < best):
                best, bi = d, i
        if bi is not None:
            used.add(bi)
            cuts.append(centers[bi])

    cuts = sorted(cuts)
    print(f"吸附到 {len(cuts)} 个真实停顿（期望 {len(paras) - 1} 个）")

    bounds = [0.0] + cuts + [total]
    segs = []
    for i in range(len(bounds) - 1):
        a, b = bounds[i], bounds[i + 1]
        segs.append({"idx": i, "start": round(a, 2), "end": round(b, 2), "dur": round(b - a, 2), "words": words[i] if i < len(words) else None})

    os.makedirs(OUT, exist_ok=True)
    for s in segs:
        out = os.path.join(OUT, f"p{s['idx'] + 1:02d}.wav")
        subprocess.run([FFMPEG, "-y", "-ss", str(s["start"]), "-to", str(s["end"]), "-i", wav, "-c:a", "pcm_s16le", out],
                       capture_output=True)

    print(f"{'段':>3} {'起':>7} {'止':>7} {'时长':>6} {'词':>4} {'实测wpm':>8}")
    for s in segs:
        wpm = (s["words"] / s["dur"] * 60) if (s["dur"] and s["words"]) else 0
        print(f"{s['idx'] + 1:>3} {s['start']:>7.2f} {s['end']:>7.2f} {s['dur']:>6.2f} {str(s['words']):>4} {wpm:>8.0f}")

    with open(os.path.join(OUT, "segments.json"), "w", encoding="utf-8") as f:
        json.dump({"total": total, "segments": segs, "words": words}, f, ensure_ascii=False, indent=2)
    print("写出", os.path.join(OUT, "segments.json"))


if __name__ == "__main__":
    main()
