# Confirm First — 3 分钟 demo 视频逐字稿（v4，按再平衡版校准）

> 每页一段英文（给 TTS 读）+ 中文（给你审）。145 词/分钟，页间留 0.6 秒静默。
> v4 改动：S4/S5 从"执行一次"改为"一次原子再平衡"；S8 补上燃料耗尽与假缺口；S9 补上"动作错了"这层。

---

## S1 · 封面（约 12 秒）

**EN**
> Most automations fail the same way: they fire on a signal that is already gone. Confirm First waits for the signal to prove itself — and then trades the gap, instead of betting on a direction.

**中文**：大多数自动化的死法是同一个——对着已经消失的信号开枪。它等信号自己证明自己，然后**去收那个缺口，而不是押一个方向**。

---

## S2 · 主网数据（约 18 秒）

**EN**
> We rebuilt every opportunity from real chain data: one hundred twenty-two of them at a thousand dollar size. Ninety-six percent vanish inside a single block. The median lifetime is zero milliseconds.

**中文**：用真实链上数据重建机会——一千美元规模下 122 个，96% 在一个块内消失，寿命中位数 0 毫秒。

---

## S3 · 迟到的代价（约 20 秒）

**EN**
> Here is the price of being late. No delay: eighty percent still profitable. Twenty blocks: thirty-seven. On Base a block is a fifth of a second, so two blocks of confirmation cost only four tenths of a second.

**中文**：不延迟 80% 能赚，晚 20 个块只剩 37%。Base 上一个块 0.2 秒，所以确认 2 个块只花 0.4 秒。

---

## S4 · 三步机制（约 16 秒）

**EN**
> The flow has three steps. A condition opens a candidate; nothing executes. It must survive N blocks — if it dies, it was a fake signal and we spend nothing. Then we act: one atomic round trip, buy on the cheap pool, sell on the expensive one. No directional bet.

**中文**：三步——条件出现只开候选不执行；必须撑过 N 个块，撑不住就判假信号、零成本；撑住了才动手，动作是**一次原子往返**：便宜池买、贵池卖，不做方向性押注。

---

## S5 · 链上账本（约 18 秒）

**EN**
> Everything is on-chain and auditable. Five rebalance rounds, each netting about twenty-two hundred basis points after both pool fees, four hundred thirty-four thousand gas inside the callback, and eighty-five hundredths of a USDC of profit written by the contract itself.

**中文**：全部上链可审计——5 轮再平衡，每轮净利约 2273bps（已扣双边手续费），回调内耗 43.4 万 gas，合约自己记账盈利 0.8533 USDC。

---

## S6 · A/B 对照（约 20 秒）★ 新增，最关键

**EN**
> Here is the difference, measured on a live testnet. Two wicks: the gap opened and closed inside one block, and the guard rejected both. Two real moves that held for three blocks: the guard fired. A naive bot would have pulled the trigger eight times in the same run.

**中文**：这是真实测试网上的差别——两次穿针（缺口在一个块内张开又闭合）全被拒；两次维持三块的真跌都执行了。同样这批操作，naive 会开 8 次枪。

---

## S7 · 真实市场（约 22 秒）

**EN**
> Real market, twenty-four hours, two pools: the median gap is eighteen basis points and it sits there for hours, because the thin pool lags. In a deep market the same gap dies in zero milliseconds — the window has to be read from data, not guessed.

**中文**：24 小时、两只真实池子：价差中位 18bps，而且一挂几小时（薄池子滞后）。深市场里同样的缺口只活 0 毫秒——所以确认窗口必须从数据里读，不能拍脑袋。

---

## S8 · 代价（约 22 秒）★ 新增

**EN**
> And the honest price. Two blocks is four tenths of a second on Base, but twenty-four seconds on a slow chain. Every evaluation costs a little on Lasna, and running out of fuel gets you silently blacklisted. A real move that lasts a single block is rejected too. And on a thin market the gap can be an artefact — we saw twenty-three percent that nobody arbed.

**中文**：诚实说代价——确认 2 块在 Base 上是 0.4 秒、在 12 秒块链上是 24 秒；每次判定在 Lasna 上花一点钱，**燃料烧干会被静默拉黑**；只活一个块的真机会也会被当成穿针放掉；薄市场的缺口可能是假象——我们见过 23% 的缺口无人问津。

---

## S9 · 收尾（约 10 秒）

**EN**
> Most automations don't lose on strategy. They lose on the trade they should never have made — or on the right signal traded the wrong way. Confirm First makes both calls on-chain, before the money moves.

**中文**：大多数自动化不是死在策略上，是死在"本就不该做的那笔"上——**或者死在"信号对了、动作错了"上**。它在钱动之前把这两个判断都做在链上。

---

# 录制要点

| 项 | 说明 |
|---|---|
| 总时长 | 口播约 2 分 40 秒 + 页间停顿 ≈ 2 分 52 秒 |
| 配音 | 沉稳男声、rate ≈ 0.95，不要激情腔 |
| 画面 | 每页停留 = 该页口播长度 + 0.6s |
| 必须看清的两帧 | S5 的控制台（5 轮 / 2273bps / 434k gas / 0.85 USDC）与 S6 的 A/B 对照 |
| 结尾 | 最后一句念完直接黑屏，不要停 logo |

# TTS 待办

- [ ] 你确认 S1–S9 英文措辞
- [ ] 我生成 9 段音频（rate 0.95）
- [ ] 合成画面 + 音轨 → 1080p / < 3 分钟 / H.264
