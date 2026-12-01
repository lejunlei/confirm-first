# 逐段合成：每段用"他自己那一段录音"当语调参考，文本取台词对应段落
# 输出：data/vo/out/p01.wav … p13.wav（音色 = GPT-SoVITS 微调权重，语调 = 他的录音）
import os
import re
import sys
import json
import subprocess

ROOT = r"D:\GPT-SoVITS-v2proplus"
sys.path.insert(0, ROOT)
os.chdir(ROOT)

from GPT_SoVITS.TTS_infer_pack.TTS import TTS, TTS_Config  # noqa: E402

CFG = os.path.join(ROOT, "tts_app", "config.yaml")
VO = r"D:\2026\11\window\demo\vo.txt"
SEG_DIR = r"D:\2026\11\window\data\vo\segs13"
OUT_DIR = r"D:\2026\11\window\data\vo\out"
TIMBRE = os.path.join(ROOT, "output", "slicer_opt", "event235-01-017.mp3")
FFMPEG = r"D:\vocaliod\bin\ffmpeg.exe"

MAX_REF = 9.8   # TTS 硬限制 3–10 秒


def paragraphs():
    txt = open(VO, encoding="utf-8").read()
    return [p.strip().replace("\n", " ") for p in re.split(r"\n\s*\n", txt) if p.strip()]


def main():
    paras = paragraphs()
    os.makedirs(OUT_DIR, exist_ok=True)

    cfg = TTS_Config(CFG)
    cfg.device = "cuda"
    tts = TTS(cfg)

    import numpy as np
    from scipy.io import wavfile

    results = []
    for i, text in enumerate(paras, start=1):
        ref = os.path.join(SEG_DIR, f"p{i:02d}.wav")
        if not os.path.exists(ref):
            print(f"缺少参考 {ref}，跳过")
            continue

        # 超过 10 秒的参考裁到 9.8 秒（TTS 硬限制）
        dur = float(subprocess.run([r"D:\GPT-SoVITS-v2proplus\runtime\ffprobe.exe", "-v", "error",
                                    "-show_entries", "format=duration", "-of", "default=nk=1:nw=1", ref],
                                   capture_output=True, text=True).stdout.strip())
        use_ref = ref
        if dur > MAX_REF:
            use_ref = os.path.join(SEG_DIR, f"_trim_p{i:02d}.wav")
            subprocess.run([FFMPEG, "-y", "-t", str(MAX_REF), "-i", ref, "-c:a", "pcm_s16le", use_ref], capture_output=True)

        tts.set_ref_audio(use_ref)
        tts.prompt_cache["refer_spec"] = [tts._get_ref_spec(TIMBRE)]

        req = {
            "text": text, "text_lang": "en",
            "ref_audio_path": use_ref, "prompt_text": text, "prompt_lang": "en",
            "no_prompt_text": False,
            "top_k": 5, "top_p": 1.0, "temperature": 1.0,
            "text_split_method": "cut5", "batch_size": 1,
            "speed_factor": 1.0, "seed": 42,
            "return_fragment": False, "parallel_infer": False, "repetition_penalty": 1.35,
        }

        chunks, sr = [], None
        for item in tts.run(req):
            if isinstance(item, dict):
                audio, sr = item["audio"], item["sample_rate"]
            else:
                a, b = item[0], item[1]
                sr, audio = (int(a), b) if isinstance(a, (int, float)) else (int(b), a)
            chunks.append(np.asarray(audio, dtype=np.float32).reshape(-1))

        arr = np.concatenate(chunks) if chunks else np.zeros(1, dtype=np.float32)
        peak = float(np.max(np.abs(arr))) if arr.size else 0.0
        if peak > 0:
            arr = arr / peak * 0.89
        out = os.path.join(OUT_DIR, f"p{i:02d}.wav")
        wavfile.write(out, sr, (arr * 32767).astype(np.int16))
        sec = len(arr) / sr
        results.append({"idx": i, "ref": os.path.basename(use_ref), "refDur": round(dur, 2), "out": out, "sec": round(sec, 2),
                        "words": len(re.findall(r"[A-Za-z']+", text))})
        print(f"p{i:02d}  ref {dur:.2f}s → out {sec:.2f}s  ({results[-1]['words']} 词)")

    with open(os.path.join(OUT_DIR, "synthesis.json"), "w", encoding="utf-8") as f:
        json.dump(results, f, ensure_ascii=False, indent=2)
    total = sum(r["sec"] for r in results)
    print(f"\n合计 {len(results)} 段 · 口播 {total:.1f}s")


if __name__ == "__main__":
    main()
