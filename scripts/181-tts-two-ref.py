# 双参考推理：语调取自用户录音，音色取自权重同音色素材
# 用法（用 GPT-SoVITS 自带 runtime 跑）：
#   D:\GPT-SoVITS-v2proplus\runtime\python.exe D:\2026\11\window\scripts\181-tts-two-ref.py
import os
import sys
import json

ROOT = r"D:\GPT-SoVITS-v2proplus"
os.chdir(ROOT)
sys.path.insert(0, ROOT)

from GPT_SoVITS.TTS_infer_pack.TTS import TTS, TTS_Config  # noqa: E402

CFG = os.path.join(ROOT, "tts_app", "config.yaml")

# ── 两个参考：一个给语调，一个给音色 ──
PROSODY = sys.argv[1] if len(sys.argv) > 1 else r"D:\2026\11\window\data\vo\segs13\p05.wav"   # 语调参考
TIMBRE = sys.argv[5] if len(sys.argv) > 5 else os.path.join(ROOT, "output", "slicer_opt", "event235-01-017.mp3")  # 音色参考
OUT = sys.argv[3] if len(sys.argv) > 3 else r"D:\2026\11\window\data\vo\test_two_ref.wav"
TEXT = sys.argv[2] if len(sys.argv) > 2 else "Confirm First. Set two numbers, then forget it."

PROSODY_TEXT = sys.argv[4] if len(sys.argv) > 4 else ""
NO_PROMPT_TEXT = (PROSODY_TEXT == "")                            # 有文本才走文本模式，否则语调不生效


def main():
    cfg = TTS_Config(CFG)
    cfg.device = "cuda"
    tts = TTS(cfg)

    # 1) 用「语调参考」建立 prompt（此时 prompt_semantic 与 refer_spec 都指向它）
    tts.set_ref_audio(PROSODY)

    # 2) 只把「音色」这一路换掉，语调 token 保持不动
    tts.prompt_cache["refer_spec"] = [tts._get_ref_spec(TIMBRE)]

    print("prompt_semantic 来源:", PROSODY)
    print("refer_spec 来源:", TIMBRE)
    print("prompt_text:", PROSODY_TEXT)

    req = {
        "text": TEXT,
        "text_lang": "en",
        "ref_audio_path": PROSODY,
        "prompt_text": PROSODY_TEXT,
        "prompt_lang": "en",
        "no_prompt_text": NO_PROMPT_TEXT,
        "top_k": 5,
        "top_p": 1.0,
        "temperature": 1.0,
        "text_split_method": "cut5",
        "batch_size": 1,
        "speed_factor": 0.9,
        "seed": 42,
        "return_fragment": False,
        "parallel_infer": False,
        "repetition_penalty": 1.35,
    }

    # 关键：推理前再次只替换音色，防止 generate 内部重新 set_ref_audio 把它覆盖回去
    chunks = []
    sr_final = None
    for item in tts.run(req):
        if isinstance(item, dict):
            audio, sr = item["audio"], item["sample_rate"]
        else:  # 老版本 yield (sr, audio) / (audio, sr)
            a, b = item[0], item[1]
            if isinstance(a, (int, float)):
                sr, audio = int(a), b
            else:
                audio, sr = a, int(b)
        chunks.append(audio)
        sr_final = sr

    import numpy as np
    from scipy.io import wavfile

    arr = np.concatenate([np.asarray(c, dtype=np.float32).reshape(-1) for c in chunks]) if chunks else np.zeros(1, dtype=np.float32)
    peak = float(np.max(np.abs(arr))) if arr.size else 0.0
    if peak > 0:
        arr = arr / peak * 0.89           # 峰值归一到 -1 dBFS，避免削波
    wavfile.write(OUT, sr_final, (arr * 32767).astype(np.int16))
    print(f"写出 {OUT} · {len(arr) / sr_final:.2f}s · sr={sr_final} · 片段 {len(chunks)} · peak {peak:.2f}")

    print(json.dumps({"ok": True, "out": OUT, "text": TEXT}, ensure_ascii=False))


if __name__ == "__main__":
    main()


