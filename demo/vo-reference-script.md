# 旁白参考音录制稿（给 GPT-SoVITS 当 prompt）

> 用途：作为 `ref_audio_path` + `prompt_text`，把"沉稳、可信、不激情"的语气注入合成。
> 一定要**逐字**念下面这段，念完告诉我你有没有改词——`prompt_text` 必须和音频完全一致，否则音色会飘。

---

## 一、英文参考稿（48 词，约 35–40 秒，念慢一点）

```
Ninety-six percent of on-chain opportunities die inside one block.
We measured it: one hundred and twenty-two real opportunities at a thousand dollars.
A condition opens a candidate, and nothing executes.
It has to survive. Then we act once, atomically, and the refusal is written on the chain.
```

念法提示：
- 句号处停顿 0.5 秒，逗号处很短
- "Ninety-six" 重音在 nine；"atomically" 不要抬高音调
- 最后一句收得平，不要上扬（上扬会显得像提问）

## 二、中文参考稿（备用，如果你更想用自己的中文音色）

```
链上一百个机会里有九十六个活不过一个块。
我们量过：一千美元规模下，真正能做的只有一百二十二个。
条件出现的时候什么都不做，只记一个候选；它得自己撑下去。
撑住了，才动手一次，做完就结束。
```

---

## 三、录完检查（我会跑这三项）

| 项 | 合格线 |
|---|---|
| 时长 | 30–45 秒（短于 20 秒语气不够，长于 60 秒容易混入别的情绪） |
| 采样率 / 声道 | ≥16kHz，单声道 |
| 响度 | 全程不削波（-3dB 以内），句间没有突然的音量跳变 |

## 四、我会怎么用

1. 起本机服务（`D:\GPT-SoVITS-v2proplus`，端口 9880）
2. 同一句话分别跑三版给你听：
   - **A** v3 底模 + 你的参考
   - **B** v2 底模 + 你的参考
   - **C** 现在的日文角色音（当对照，你会立刻听出差别）
3. 你挑一版，我再跑完整十条（约 271 词），逐段核对时长是否和 PPT 页对齐

> 我听不到音频，最终判断在你。我能给的是：时长、响度、有没有截断、逐段是否都对上时间轴。
