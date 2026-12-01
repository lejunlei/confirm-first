# 用 edge-tts 生成三段英文男声，作为"音色参考"（音色专业、不吃算力）
import asyncio
import os

import edge_tts

TEXT = ("We stopped guessing and started measuring these gaps instead of assuming. "
        "How long does one of them actually live?")
OUT = r"D:\2026\11\window\data\vo"

VOICES = [
    ("christopher", "en-US-ChristopherNeural"),
    ("guy", "en-US-GuyNeural"),
    ("ryan", "en-GB-RyanNeural"),
    ("william", "en-AU-WilliamMultilingualNeural"),
]


async def main():
    for tag, voice in VOICES:
        path = os.path.join(OUT, f"timbre_{tag}.mp3")
        await edge_tts.Communicate(TEXT, voice, rate="-8%").save(path)
        print("wrote", path)


if __name__ == "__main__":
    asyncio.run(main())
