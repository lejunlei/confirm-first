# 用 VAD + ASR 定位录音里的句子边界与文本（不猜时间点）
# 用法：D:\GPT-SoVITS-v2proplus\runtime\python.exe scripts\182-asr-align.py
import os
import json
import subprocess
import glob

HOME = os.path.expanduser("~")
CACHE = os.path.join(HOME, ".cache", "modelscope", "hub", "iic")
VAD_DIR = os.path.join(CACHE, "speech_fsmn_vad_zh-cn-16k-common-pytorch")
SV_DIR = os.path.join(CACHE, "SenseVoiceSmall")

FFMPEG = r"D:\vocaliod\bin\ffmpeg.exe"
SRC = r"C:\Users\123\Documents\录音\录音.m4a"
WORK = r"D:\2026\11\window\data\vo"
FULL = os.path.join(WORK, "full_16k.wav")
OUT_JSON = os.path.join(WORK, "align.json")


def to_wav(src, dst, sr=16000):
    subprocess.run([FFMPEG, "-y", "-i", src, "-ar", str(sr), "-ac", "1", "-c:a", "pcm_s16le", dst],
                   check=True, capture_output=True)
    return dst


def main():
    os.makedirs(WORK, exist_ok=True)
    if not os.path.exists(FULL):
        to_wav(SRC, FULL)

    from funasr import AutoModel

    print("加载 VAD…")
    vad = AutoModel(model=VAD_DIR, disable_update=True, log_level="ERROR")
    res = vad.generate(input=FULL, max_single_segment_time=30000)
    segs = res[0]["value"] if res and res[0].get("value") else []
    print(f"VAD 切出 {len(segs)} 段语音")

    # 只看前面几段，找 3–10 秒、适合当参考的
    cands = []
    for i, (s, e) in enumerate(segs[:12]):
        dur = (e - s) / 1000.0
        if 3.0 <= dur <= 10.0:
            cands.append({"idx": i, "start": s / 1000.0, "end": e / 1000.0, "dur": round(dur, 2)})
    print("候选片段：")
    for c in cands:
        print(f"  #{c['idx']}  {c['start']:.2f}s → {c['end']:.2f}s  ({c['dur']}s)")

    if not cands:
        print("没有 3–10 秒的段，退回最长的一段")
        best = max(segs[:12], key=lambda x: x[1] - x[0])
        cands = [{"idx": 0, "start": best[0] / 1000.0, "end": best[1] / 1000.0, "dur": round((best[1] - best[0]) / 1000.0, 2)}]

    print("加载 ASR（SenseVoice）…")
    asr = AutoModel(model=SV_DIR, disable_update=True, log_level="ERROR")

    for c in cands[:4]:
        clip = os.path.join(WORK, f"seg_{c['idx']:02d}.wav")
        subprocess.run([FFMPEG, "-y", "-ss", str(c["start"]), "-to", str(c["end"]), "-i", FULL, "-c:a", "pcm_s16le", clip],
                       check=True, capture_output=True)
        r = asr.generate(input=clip, language="en", use_itn=True, batch_size_s=60)
        text = (r[0].get("text") or "").strip() if r else ""
        c["text"] = text
        c["clip"] = clip
        print(f"  #{c['idx']} [{c['dur']}s] {text}")

    with open(OUT_JSON, "w", encoding="utf-8") as f:
        json.dump({"vad_segments": [[s / 1000.0, e / 1000.0] for s, e in segs], "candidates": cands}, f, ensure_ascii=False, indent=2)
    print("写出", OUT_JSON)


if __name__ == "__main__":
    main()
