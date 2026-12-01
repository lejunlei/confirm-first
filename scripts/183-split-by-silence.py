# 用静音切分录音（段间长停顿 → 直接得到 13 段），并把每段时长算出来
# 用法：python scripts/183-split-by-silence.py <wav> [--gap=0.6] [--min=0.6]
import os
import sys
import json
import subprocess

FFMPEG = r"D:\vocaliod\bin\ffmpeg.exe"
FFPROBE = r"D:\GPT-SoVITS-v2proplus\runtime\ffprobe.exe"
OUT = r"D:\2026\11\window\data\vo\segs"


def probe(path, entries="format=duration"):
    r = subprocess.run([FFPROBE, "-v", "error", "-show_entries", entries, "-of", "default=nk=1:nw=1", path],
                       capture_output=True, text=True)
    return r.stdout.strip()


def detect_silences(wav, noise="-32dB", dur=0.35):
    r = subprocess.run([FFMPEG, "-hide_banner", "-i", wav, "-af", f"silencedetect=noise={noise}:d={dur}", "-f", "null", "NUL"],
                       capture_output=True, text=True, errors="ignore")
    starts, ends = [], []
    for line in r.stderr.splitlines():
        if "silence_start:" in line:
            starts.append(float(line.split("silence_start:")[1].split()[0]))
        elif "silence_end:" in line:
            parts = line.split("silence_end:")[1].split()
            ends.append(float(parts[0]))
    return list(zip(starts, ends))


def main():
    wav = sys.argv[1]
    gap_min = float(sys.argv[2]) if len(sys.argv) > 2 else 1.5
    noise = sys.argv[3] if len(sys.argv) > 3 else "-22dB"
    os.makedirs(OUT, exist_ok=True)
    total = float(probe(wav))

    sil = detect_silences(wav, noise=noise, dur=min(0.35, gap_min / 3))
    # 用长停顿作为切点：停顿 ≥ gap_min 秒，且不在首尾
    cuts = []
    for s, e in sil:
        if (e - s) >= gap_min and e < total - 0.3:
            cuts.append(e)

    bounds = [0.0] + cuts + [total]
    segs = []
    for i in range(len(bounds) - 1):
        a, b = bounds[i], bounds[i + 1]
        if b - a < 0.8:      # 太短的丢弃（噪声）
            continue
        segs.append({"idx": len(segs), "start": round(a, 2), "end": round(b, 2), "dur": round(b - a, 2)})

    print(f"总时长 {total:.2f}s · 检出长停顿 {len(cuts)} 处 · 切成 {len(segs)} 段")
    for s in segs:
        print(f"  #{s['idx']:02d}  {s['start']:>7.2f} → {s['end']:>7.2f}   {s['dur']:>5.2f}s")

    meta = os.path.join(OUT, "segments.json")
    with open(meta, "w", encoding="utf-8") as f:
        json.dump({"wav": wav, "total": total, "segments": segs}, f, ensure_ascii=False, indent=2)
    print("写出", meta)

    # 导出每段
    for s in segs:
        out = os.path.join(OUT, f"seg_{s['idx']:02d}.wav")
        subprocess.run([FFMPEG, "-y", "-ss", str(s["start"]), "-to", str(s["end"]), "-i", wav, "-c:a", "pcm_s16le", out],
                       capture_output=True)
    print(f"已导出 {len(segs)} 个片段到 {OUT}")


if __name__ == "__main__":
    main()
