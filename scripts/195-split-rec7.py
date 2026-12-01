# 把新录音按停顿切成 8 段，并对齐到 vo.txt 的 8 块词数
import json
import os
import re
import subprocess
import sys

SRC = r"C:\Users\123\Documents\录音\录音 (7).m4a"
ROOT = r"D:\2026\11\window"
VO = os.path.join(ROOT, "demo", "vo.txt")
WORK = os.path.join(ROOT, "data", "vo")
SEG_DIR = os.path.join(WORK, "segs8_v2")
NORM = os.path.join(WORK, "rec7_norm.wav")
FFMPEG = r"D:\vocaliod\bin\ffmpeg.exe"
FFPROBE = r"D:\GPT-SoVITS-v2proplus\runtime\ffprobe.exe"


def dur(path):
    out = subprocess.run([FFPROBE, "-v", "error", "-show_entries", "format=duration",
                          "-of", "default=nk=1:nw=1", path], capture_output=True, text=True).stdout.strip()
    return float(out)


def paragraphs():
    txt = open(VO, encoding="utf-8").read()
    return [p.strip().replace("\n", " ") for p in re.split(r"\n\s*\n", txt) if p.strip()]


def main():
    os.makedirs(SEG_DIR, exist_ok=True)
    paras = paragraphs()
    words = [len(re.findall(r"[A-Za-z']+", p)) for p in paras]
    total_words = sum(words)

    # 1) 统一响度再检测，避免录音偏小声导致检测不到停顿
    subprocess.run([FFMPEG, "-y", "-i", SRC, "-af", "loudnorm=I=-16:TP=-1.5:LRA=11",
                    "-ar", "16000", "-ac", "1", NORM], capture_output=True, check=True)
    total = dur(NORM)
    print(f"录音 {total:.1f}s · {total_words} 词 · 平均 {total_words / total * 60:.0f} wpm")

    # 2) 找停顿
    log = subprocess.run([FFMPEG, "-hide_banner", "-i", NORM, "-af", "silencedetect=noise=-22dB:d=0.35",
                          "-f", "null", "NUL"], capture_output=True, text=True).stderr
    starts = [float(x) for x in re.findall(r"silence_start: ([\d.]+)", log)]
    ends = [float(x) for x in re.findall(r"silence_end: ([\d.]+)", log)]
    mids = [(s + e) / 2 for s, e in zip(starts, ends) if 1.0 < (s + e) / 2 < total - 1.0]
    print(f"检测到 {len(mids)} 个可切停顿")

    # 3) 按词数比例给期望边界，再吸附到最近的真实停顿
    cum, acc = [], 0
    for w in words:
        acc += w
        cum.append(acc)
    expected = [total * c / total_words for c in cum[:-1]]
    bounds, used = [], set()
    for i, e in enumerate(expected, start=1):
        cands = [(abs(m - e), m) for j, m in enumerate(mids) if j not in used and abs(m - e) < 8.0]
        if cands:
            d, m = min(cands)
            used.add(mids.index(m))
            bounds.append((m, f"snap {d:.1f}s"))
        else:
            bounds.append((e, "按比例"))
    print("边界:", ", ".join(f"{b:.1f}({k})" for b, k in bounds))

    # 4) 切
    pts = [0.0] + [b for b, _ in bounds] + [total]
    rows = []
    for i in range(len(pts) - 1):
        a, b = pts[i], pts[i + 1]
        pad_s, pad_e = min(0.15, a), min(0.15, total - b)
        out = os.path.join(SEG_DIR, f"p{i + 1:02d}.wav")
        subprocess.run([FFMPEG, "-y", "-ss", f"{max(0, a - pad_s):.3f}", "-to", f"{min(total, b + pad_e):.3f}",
                        "-i", NORM, "-c:a", "pcm_s16le", "-ar", "32000", "-ac", "1", out], capture_output=True, check=True)
        d = dur(out)
        wpm = words[i] / d * 60 if d else 0
        rows.append({"seg": i + 1, "words": words[i], "dur": round(d, 2), "wpm": round(wpm)})
        print(f"p{i + 1:02d}  {words[i]:>2} 词  {d:6.2f}s  {wpm:5.0f} wpm  {'⚠️' if not 80 <= wpm <= 200 else ''}")

    json.dump({"src": SRC, "total": round(total, 2), "rows": rows},
              open(os.path.join(SEG_DIR, "report.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=2)
    print("\n写出", SEG_DIR)


if __name__ == "__main__":
    main()
