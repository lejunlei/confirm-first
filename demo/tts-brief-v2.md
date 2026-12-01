# TTS 重做要求 v2（最新台词 · 8 段）

给执行方：按**下面这份文字逐字念**，不要改写、不要增删、不要"顺手润色"。上一版文字已作废（措辞与顺序都变了）。

---

## 一、要念的文字（逐字，8 段，共 290 词）

**S1**
At three in the morning two pools on the same pair disagree. Your bot takes the gap, the trade lands after the gap has closed, and you have paid gas for nothing.

**S2**
We measured that pair for seventy-four hours on Base mainnet, close to three hundred thousand swaps. A hundred and twenty-two gaps were worth trading at a thousand dollars. Eighty-eight percent were gone before the second block, and only four percent were still there two blocks later.

**S3**
So the guard confirms first. A gap opens a candidate and nothing executes. It waits the blocks you set, and if the gap still holds it acts once, atomically.

**S4**
That wait is why you can leave it alone. There is no process of yours to keep alive, no gas of yours to top up, no books of yours to reconcile.

**S5**
Last night it fired thirty times with nobody watching. If it stops, the money is capped and frozen, so stopping does not mean losing.

**S6**
The action is a separate contract. Point the recorder address somewhere else and the same rule runs a rebalance, a profit sweep or a circuit breaker.

**S7**
Money leaving is checked on its own. A round that cannot clear break-even reverts, and withdrawals are capped per transaction and per window. The books read thirty fires, three refusals, nine rounds, one USDC of profit and two switch transactions.

**S8**
It needs fast chains, where two blocks is four tenths of a second, and it will not act on a gap that lasts a single block. What you get back is the watching: set the two numbers, point it at the job, and it keeps its own books while you do something else. Confirm first, then forget it.

---

## 二、音频规格

| 项 | 要求 |
|---|---|
| 采样率 / 声道 / 位深 | **32 kHz / 单声道 / 16-bit PCM wav**（与上一版一致） |
| 单段峰值 | **0.89 ± 0.01**（≈ −1.0 dBFS），不得出现 0 dBFS 或削波 |
| 单段 RMS | **−16 ~ −14 dBFS**（段与段之间差 ≤1 dB） |
| 语速 | **每段 120–155 词/分**；超范围先用 `atempo` 调，**不许改文字** |
| `atempo` 上限 | **1.30**（超过会听出变调），低于 0.90 也不要用 |
| 段间停顿 | **0.45 秒**静音（不要更长，也不要贴死） |
| 段首段尾 | 各留 **0.15 秒**静音，不要切在气口上 |
| 命名 | `p01.wav … p08.wav` + 拼接版 `full_narration.wav` |
| 输出目录 | `D:\2026\11\window\data\vo\out\final`（覆盖旧文件，先备份到 `final_v1/`） |

---

## 三、读法（这几处决定听起来像不像人）

1. **数字按口语念**：`seventy-four hours`、`close to three hundred thousand`、`a hundred and twenty-two`、`ninety-six percent`、`four tenths of a second`、`one USDC`（念 "one U-S-D-C"，逐字母）。不要念成 "297,000"。
2. **`confirm first` 是重音词**：S3 句首、S8 句末各一次，念得比周围慢半拍、略重。这是全片的主线，别带过去。
3. **S4 的三连要平推**：`no process of yours … no gas of yours … no books of yours`，三个 `of yours` 都轻读，重音落在 `process / gas / books`。
4. **S7 是一串数字**，节奏要稳：`thirty fires, three refusals, nine rounds, one USDC of profit and two switch transactions`——用逗号断，不要在 `one USDC` 后大喘气。
5. **S8 最后一句收住**：`Confirm first, then forget it.` 之后**不要拖尾音**，留 0.15 秒就断。
6. 整体基调：**陈述，不推销**。不要上扬的"广告腔"，不要刻意热情。

---

## 四、必须回报的验收表

每段一行，缺一项视为未完成：

| seg | words | dur(s) | wpm | atempo | peak | RMS(dBFS) | clip |
|---|---|---|---|---|---|---|---|

外加：
- `full_narration.wav` 的**实测总时长**（要求落在 **120–130 秒**）
- 是否出现任何 **>0.95 的采样点**（有就是削波，重做该段）
- 每段的**首句是否被切掉**（听一遍开头 0.2 秒）

---

## 五、两条硬约束

1. **文字一个字都不许改。** 如果某段念不到 155 词/分以内，用 `atempo` 压到 1.30 为止；再不行就回报，我改文字，你不要自己改。
2. **不要加背景音乐、不要加混响、不要降噪到发闷。** 就是干声。

---

## 六、参考：上一版的实际数据（用来对齐手感）

上一版 8 段合计 122.1 秒，语速 126–154 词/分，峰值 0.894–0.896，RMS −15.4 ~ −14.9 dBFS，零削波。这一版文字略长（290 词 vs 之前），总长会到 **125–132 秒**，属正常。
