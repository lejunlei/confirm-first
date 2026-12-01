# Confirm First 视频交接报告

2026 年 12 月 1 日 · v6 Fenrir 降噪版已确认定稿

## 交付文件

| 文件 | 用途 |
| --- | --- |
| [定稿 MP4](vid/confirm-first-v6-fenrir-clean.mp4) | 对外使用的成片。2 分 16.60 秒，1920 × 1080，30 fps，H.264，48 kHz 单声道 AAC。 |
| [定稿旁白 WAV](../data/vo/out/confirm-first-v6-fenrir-narration-clean.wav) | 后续配字幕、换封装或重新剪辑的音频母带。32 kHz，24 位 PCM，单声道，136.5917 秒。 |
| [画面关键帧](vid/qa/v6-fenrir-review.jpg) | 浏览主要镜头。取自降噪前的 Fenrir 版，降噪版的画面数据与之相同。 |
| [降噪前 MP4](vid/confirm-first-v6-fenrir.mp4) · [降噪前 WAV](../data/vo/out/confirm-first-v6-fenrir-narration.wav) | 音频对照及重新处理的源文件。 |

## 成片时间轴

下表按 Fenrir 成片剪辑记录取值，时间包含段间停顿。制作字幕时以定稿 WAV 的实际发声点为准。

| 区间 | 内容 |
| --- | --- |
| 00:00.00–00:11.41 | 开场直接给拒绝结果。218 bps 的价差持续 0 个块。 |
| 00:11.41–00:29.82 | Base 主网样本。约 74 小时、近 30 万笔 swap、122 个可交易价差，88% 在第二个块前消失。 |
| 00:29.82–00:47.68 | 同一候选从 9 bps 开启，持续 24 个块，随后护栏触发给 circuit breaker 的回调。 |
| 00:47.68–01:00.22 | 解释为什么可以无人值守。 |
| 01:00.22–01:11.08 | 无人值守触发 30 次，交代资金上限和冻结。 |
| 01:11.08–01:23.36 | rebalancer → 切换交易 → circuit breaker 生效。 |
| 01:23.36–01:52.65 | 出金限制、9 轮与决策账本。约 01:49.40 起留出 3.25 秒展示回调证据。 |
| 01:52.65–02:16.60 | 快链适用边界、设置方式和收尾。 |

市场样本来自 **Base 主网**，控制台画面是 **Sepolia 演示**。如需改字幕或截取片段，请保留各自的链标识。第 7 段的约 12% 是基于「每轮使用 1 USDC」的平均值表达，字幕应保留这个条件。

## 配音与复核

- 最终旁白用本地 Kokoro `am_fenrir`，逐句合成后剪接。成片节奏包含句间停顿和交易证据的留屏时间。
- 针对用户听到的持续电子声，从原始 WAV 对 4.8、9.6、14.4 kHz 做窄带陷波。三处干扰分别衰减约 25.5、26.9、26.9 dB，100 Hz–4.5 kHz 的总能量变化小于 0.01 dB。
- 定稿 MP4 已完整解码校验。视频流 SHA-256 与降噪前一致，共 4,098 帧。音视频均从 0.000 秒起，定稿 WAV 与降噪前的样本数一致。片长符合 3 分钟要求。
- 用户已确认使用降噪版。若只修音频，以 WAV 母带为起点，把新音轨封装进 MP4 时可直接复制现成视频流。

## 制作参考

- [v6 分镜脚本](video-script.md)和[早期旁白稿](vo.txt)保留制作过程。脚本里的约 2:31 是预估时间，早期 [v3 交接说明](video-handoff.md)里的 127.33 秒属于旧版。重剪和制字幕以本报告时间轴及成片为准。
- [回放面板](vid/replay.html)可以用 `?n=1`、`?n=2`、`?n=3` 查看三个状态。[第一张](vid/qa/replay-n1.png) · [第二张](vid/qa/replay-n2.png) · [第三张](vid/qa/replay-n3.png)
- 交易哈希和合约地址可在 [链上证据文件](evidence.json) 查找。

## 成片合成文本

以下为本版的 TTS 输入，供补录或做字幕时对照。`USDC` 在合成时按字母读。

**B1**

> Here is the guard refusing a trade. The gap was two hundred eighteen basis points, and it lasted zero blocks. It never got to act.

**B2**

> We studied the pair on Base mainnet for seventy four hours. The sample had almost three hundred thousand swaps. At one thousand dollars per trade, we found one hundred and twenty two tradable gaps. Eighty eight percent were gone before the second block.

**B3**

> The one it did take looked the same at first. A candidate opened at nine basis points. It held for twenty four blocks. Then the guard fired a callback to the circuit breaker. Between those two moments, nothing happened.

**B4**

> Which is why you can forget about it. There is no process of yours to keep alive, no gas of yours to top up, no books of yours to check.

**B5**

> Last night it fired thirty times with nobody watching. If it stops, the money is capped and frozen, so stopping does not mean losing.

**B6**

> The action is a separate contract. Right now it is the rebalancer. One transaction moves it to the circuit breaker, and the guard itself does not change.

**B7**

> Money leaving is checked on its own. A round that cannot clear break even reverts, and withdrawals are capped per transaction and per window. Nine rounds closed above that line. That is about twelve percent on average if each round used one USDC. And the books are on chain: thirty fires, three refusals, two switch transactions.

**B8**

> On a fast chain like Base, two blocks take about four tenths of a second. If a gap lasts just one block, the guard skips it. Set the two numbers. Point it at the job, and the guard keeps its own books while you do something else. Confirm first, then forget it.
