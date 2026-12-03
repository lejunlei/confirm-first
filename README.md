# Confirm First · 稳一手

> 你的自动化看到信号就动手。它先问一句：**这个信号撑得住吗？** 撑得住，才用一次**原子再平衡**把差价收掉。

一个 Reactive Contract 护栏 + 一个执行金库：条件出现时**只开候选、不执行**；只有条件撑满 `confirmBlocks` 个源块才真正动手——动手方式不是单向押注，而是**在便宜的池子买入、在贵的池子卖出，一次交易内完成往返**，赚的是两池收敛的确定性差价。撑不住的判为假信号，作废，一分钱不花。所有计数与盈亏都在链上，可审计。

---

## Submission · Track 2 "Set It and Forget It"

**Demo video (2:16)**: attached to the DoraHacks submission. Its script, timeline and the exact on-screen numbers are documented in [`demo/video-handoff-final.md`](demo/video-handoff-final.md) so the video can be checked against this repo. The video file itself is not committed here; the repo stays clone-able.

**Live contracts**

| Role | Chain | Address |
|---|---|---|
| Guard (Reactive Contract) | Reactive Lasna 5318007 | `0x81b65db6ae4454739edcdd97b3dae345388ab009` |
| Executor: atomic rebalance | Ethereum Sepolia | `0xdd22f747ba50dc9cc0e2a4793b17d5c5ad351578` |
| Executor: profit sweep | Ethereum Sepolia | `0x48dae23e6c299f9bd0ce3fc333088c363d678f31` |
| Executor: circuit breaker | Ethereum Sepolia | `0x895eb804b8255386011cc45055117afc1bef37f5` |
| Demo target (pausable) | Ethereum Sepolia | `0xbb7a8eec62154b7395c16473988ff17a80cfa129` |

**Source event → Reactive → callback (one full loop, 1 block of latency)**

1. Source swap on Sepolia, block 12,236,672 — [`0x5cc55a5c…`](https://sepolia.etherscan.io/tx/0x5cc55a5c42025dd5ba1aeb91467c4b8ca653425efad9fbcafa057c9a619305c7)
2. Reactive transaction on Lasna, block 9,534,310 — [`0x5687bf86…`](https://lasna.reactscan.net/tx/0x5687bf862fb22f0f60b3772fcac59c98ab23519ea3617bc72aefc79b7502ceba)
3. Callback on Sepolia, block 12,236,673 (gas 859,318, target = circuit breaker) — [`0x90faafe0…`](https://sepolia.etherscan.io/tx/0x90faafe0854ab02dcca245d14d9f5b37dbfd672e137954b6c76de96f9f68ada8)

Strategy switch, one transaction, guard unchanged: [`0x00b02cdd…`](https://lasna.reactscan.net/tx/0x00b02cdddcfc2eeb3c419e9e730fa8eb352842f26d3519c7895558fb5a605a87) · [`0x7e0ae886…`](https://lasna.reactscan.net/tx/0x7e0ae886b3081f59da28670b0a2c3a9683bdcc596668a792085446720b364ffe)

Machine-readable copy: [`demo/evidence.json`](demo/evidence.json). Video script and shot list: [`demo/video-handoff-final.md`](demo/video-handoff-final.md).

**Console, as a static snapshot:** https://lejunlei.github.io/confirm-first/ — a point-in-time capture of the running console (ledger, spread, strategy slot), not a live connection. The footer says when it was taken.

**Two limits, stated up front.** It needs fast chains — two blocks is 0.4 s on Base and 24 s on a 12-second chain, so on a slow chain the wait costs more than the signal is worth. And it only sees whether a gap survived N blocks; it does not check liquidity and has no direction awareness.


**Track 2 · Set It and Forget It**（Reactive Omni Buildathon）

---

## 它盯的是什么

**WETH / USDC**，Ethereum Sepolia 上两只真实 Uniswap V3 池：

| 池 | 费率档 | 地址 |
|---|---|---|
| A | 0.05% | `0x3289680dD4d6C10bb19b899729cda5eEF58AEfF1` |
| B | 0.30% | `0x6Ce0896eAE6D4BD668fDe41BB784548fb8F59b50` |

判据是两池中间价的相对差：`gap = |(sqrtP_A / sqrtP_B)² − 1| × 10000` bps。同一交易对，小数位自动抵消，不需要知道 token 顺序。

**必须先说清楚的一组数字**（否则会被误读成"能赚钱"）：

```
池 A ≈ 39,274 USDC/WETH      池 B ≈ 39,424 USDC/WETH      价差 = 38 bps
跨这两池的硬成本 = 0.05% + 0.30% = 35 bps
→ 净剩 3 bps：这不是"机会"，是"成本地板"，没人有动机去关，所以它长期挂着
```

本项目交付的是**判定机制**，不是收益。真实市场的机会寿命见下。

---

## 为什么需要它

把 Base 主网 **74.5 小时、29.7 万条** Uniswap V3 事件按「扣完手续费与滑点后净边际为正」重算，得到 122 个真机会（$1,000 规模）：

| 寿命 | 比例 |
|---|---|
| 活过 1 个块 | 12% |
| 活过 2 个块 | **4%** |
| 中位数 | **0 ms** |

延迟的代价同样被量了出来（同一批机会重放）：不延迟 80% 仍有利可图，晚 1 块 66%，晚 20 块只剩 37%。

---

## 机制

```
① 缺口 ≥ minGapBps → 开「候选」，记 startBlock，不执行任何动作
② 下一个源事件仍在门槛上 → 继续等；掉回门槛以下 → CandidateExpired，零成本
③ 撑满 confirmBlocks 个源块 → Fired，发一次回调执行
     开火后进入 cooldownBlocks 冷却期，同一段缺口不再重复开枪
```

---

## 动作：一次原子再平衡（这一版的关键修正）

**信号是相对量（两池价差），动作也必须是相对量。** 早期版本用同一个信号去做**单向买入**——那是隐性方向性下注：鲸鱼把池 A 买高 26%，护栏照样"看到缺口就买"，于是买在了被推高的价位上。用户一句「你不如做再平衡」把这个问题点破，动作因此改成：

```
回调落地 → 读两池 slot0，判断哪边便宜
        → ① 便宜池：USDC → WETH
        → ② 贵池  ：同一笔 WETH → USDC
        → 记账本：usdcIn / wethMid / usdcOut / profitBps
```

**进出都是 USDC，没有方向性暴露**：差价收敛多少就赚多少，不收敛就`thinEdge` 跳过——**连 swap 的 gas 都不花**。

`RebalanceVault`（Ethereum Sepolia `0xc803b1b5f0aafe956ff911ab069febd443596c35`）四道闸：

| 闸 | 作用 |
|---|---|
| `minProfitBps`（默认 50） | 净利（已扣双边 0.35% 手续费）低于阈值不动手 |
| `maxRounds`（默认 20） | 轮次上限，防止无限跑 |
| `cooldownBlocks`（默认 300） | 开完一轮静默 N 块，同一段缺口不重复吃 |
| `paused` + `withdrawUSDC/withdrawWETH/withdrawAll` | 随时暂停、随时取回 |

### 实测（5 轮，全部盈利，可链上复核）

| 块 | 投入 | 中间 | 回款 | 净利 |
|---|---|---|---|---|
| 12233155 | 1.0000 | 0.00002029 WETH | 1.227609 | **2276 bps** |
| 12233158 | 0.2500 | 0.00000507 | 0.306902 | 2276 bps |
| 12233160 | 0.5000 | 0.00001015 | 0.613803 | 2276 bps |
| 12233162 | 1.0000 | 0.00002029 | 1.227605 | 2276 bps |
| **12233206** | **1.0000** | **0.00002029** | **1.227398** | **2273 bps** |

最后一行是**护栏回调触发的**（不是手工调用）：回调交易 `0xcee69cab…`，`gasUsed 434,151`，触发时价差 23.17%。累计净利 **0.853317 USDC**，本金约 3.8 USDC。

> ⚠️ 22% 的利润是**测试网幻觉**：主网这种缺口一个块内就被十几个机器人吃平。真实世界里可捕获的只有"成本地板之上那几 bps"。这里证明的是**机制闭环与记账**，不是收益率。

### gas 有个反直觉的坑

价差越大，`swap` 跨的 tick 越多、越贵。实测：23% 缺口上的**首笔 1,153,246 gas**（超过回调预算），成交一次后价格落进大档区，后续只要 **340k–434k**。所以风控是**单笔小 + 报价下限**，而不是"价差越大越猛"。

### 单量：按缺口算，不拍脑袋

固定单量是错的，但"按当前价线性外推"也是错的——它**忽略了自己的价格冲击**，会把大单的利润算高（旧版本就是这么把一笔净利 −2bps 的单报成"值得做"的）。

正确做法有一条现成的等价：**V3 在当前 tick 内等价于恒定乘积池**，虚拟储备

```
x = L · 2^96 / sqrtP      （token0 = USDC）
y = L · sqrtP / 2^96      （token1 = WETH）

买腿  wethOut  = y₁·inEff / (x₁ + inEff)        inEff  = Δ·(1−f₁)
卖腿  usdcBack = x₂·wethEff / (y₂ + wethEff)    wethEff = wethOut·(1−f₂)
利润  profit(Δ) = usdcBack − Δ                   ← 凹函数，唯一极大值
```

合约用**三分搜索**（40 次迭代 + 邻域精搜，纯算术约 2 万 gas）求极大值；**无利可图返回 0**，让上层走"缺口不够本"跳过。

**但实测给出一个反直觉结论**：小资金下最优单量**永远顶到资金上限**——

| 缺口 | 最优单量 | 净利 | 固定 1 USDC 的净利 |
|---|---|---|---|
| 35 bps | 5.00 | 33 bps | 0.003301 |
| 300 bps | 5.00 | 298 bps | 0.029796 |
| 1000 bps | 5.00 | 998 bps | 0.099782 |
| 2300 bps | 5.00 | 2298 bps | 0.229756 |

因为单量相对池深太小（池子 x≈364 万 USDC、y≈61 WETH 时，5 USDC 只推价格 0.0001%），冲击可忽略。**所以这个算法真正的价值是"闸"——缺口小于双边费率时拒绝出手；要放大收益，唯一有效动作是提高资金上限。**

---

### 环路延迟

| 链 | 出块 | 源事件 → 回调落地 |
|---|---|---|
| Base Sepolia | 200 ms | **2 秒** |
| Ethereum Sepolia | 12 s | 12–24 秒（二值分布） |

**结论：确认窗口只在快链上成立。** 2 个块在 Base 上是 0.4 秒；在 12 秒块的链上是 24 秒，那条链上不该用这个机制。

### 分路径 gas（Lasna，102 gwei）

| 路径 | gas | 成本 |
|---|---|---|
| 早退（不动作） | 23,766 | 0.0024 |
| 开候选 | 43,677 | 0.0045 |
| 开火 | 125,721 | 0.0128 |

**其中每次调用的交易固有开销约 21,000 gas，占早退的 88%** —— 所以成本优化的方向是「少被叫醒」（冷却期、缩小订阅面），而不是抠代码。

### 真实市场（24 小时，292 个观测点）

- 价差分布：p50 **18 bps**，p90 126 bps，max **769 bps**
- 价差 ≥ 30 bps 的段落 6 段，其中**撑不过 2 个块的只有 2 段**（真·穿针）：
  - 块 `12221636`，单块，峰值 **5.87%**
  - 块 `12222734`，单块，峰值 **0.38%**
- 其余 4 段是持续几分钟到一小时的真位移

**薄市场的缺口是结构性的、能挂几小时；深市场（Base 主网）同样的缺口活 0 毫秒。** 这是同一套逻辑在两种市场里的表现。

### 防穿针 A/B（Base Sepolia，200 ms 块）

同一批操作、两种策略：

| 场景 | 结果 |
|---|---|
| 穿针（400bps 拉起后 1 块内抹平）× 2–3 | 候选 +N，**作废 +N，开火 0** |
| 真跌（缺口维持 3 个块）× 2 | **开火 +3** |
| naive「看到就开枪」同场景 | 会开 8 次 |

---

## 金库的三把锁（保住本金，不靠信念）

| 锁 | 做法 | 怎么验证它真的有效 |
|---|---|---|
| **保本线不变量** | 卖腿下限取 `max(预期×(1−滑点), 投入×(1+minProfitBps))`，成交后再 `require(got ≥ 保本线)`，达不到整笔回滚 | 把 `minProfitBps` 故意设成 **5000（50%）**，那一轮必须回滚且**本金分毫不动**（实测余额不变，只损 gas） |
| **价格移动上限** | `exactInputSingle` 的 `sqrtPriceLimitX96` **不传 0**，按 `priceMoveBps` 算边界（买入腿 sqrtP 下降、卖出腿上升，`×(10000∓m/2)/10000`） | 一个参数同时封顶**滑点、被夹空间、跨过的 tick 数（=gas）** |
| **单轮敞口硬顶** | `maxTradeUsdc` 独立于 `setParams` | 把 `tradeUsdc` 设成 100 USDC，实际仍只用 `maxTradeUsdc` |

配套：`debugRebalance()` 脱钩入口 + 可调单量的 `setParams`，让"预热"和"故意触发回滚"都能测。

> 起因是一次真实曝光：早期版本只有单向买入，鲸鱼把池 A 拉高 26% 后它在 48,804 买入——**信号是相对量（价差），动作却是方向下注**。改法是把动作也变成相对量：便宜池买 + 贵池卖，进出都是 USDC。

---

## 上线前必须预热（gas 冷启动）

价格刚被推到大缺口时，`swap` 要跨很多从未触碰过的 tick，**首轮 gas 飙到 1.15–1.24M**，超过回调预算（`CALLBACK_GAS 1.2M` 里到目标只有约 975k）→ 回调 OOG，白付 0.033 lREACT。

```
首轮（冷）  1,153,246 – 1,239,125   ← 会 OOG
之后各轮       361,096 – 443,304    ← 稳在预算内
```

**做法**：上线前用极小单量（如 0.0005 USDC）跑一次 `debugRebalance()` 把 tick/storage 预热掉，再放开正常单量。预热是链下调用，不占回调预算。

---

## 三道防线（托管型自动化的底线）

1. **可取回**：`withdraw(amount)` / `withdrawAll()` —— 钱进得去，也出得来
2. **预算闸**：`maxSelfFundTotal`，自补到上限即停，不会无限续命
3. **刹车**：`setActive(false)` 退订订阅，立刻停止、不再花钱

配套 **`scripts/119-preflight.mjs`**：**上链前必跑**。它在本地检查字节码里有没有 `withdraw` 选择器、预算闸、刹车、参数、体积与部署 gas 预估，全过才允许部署。

> 这条是被真金白银教出来的：早期版本没有 `withdraw`，一笔 0.81 lREACT 永远锁死在合约里。预检就是为了让这种事在部署前被拦住。

---

## 自给自足

合约把 lREACT 存在**自己的余额**里，`react()` 里检查储备（`SYSTEM.reserves` / `SYSTEM.debt`），低于 `RESERVE_FLOOR` 或欠费时调用 `depositTo{value}(address(this))` 给自己补。

**注意**：一旦欠费会被拉黑、`react()` 不再被调用，事后补已经来不及——所以必须**主动补**，不能靠 `coverDebt()` 事后救。

节流不能把储备饿死：自补间隔必须小于「储备 ÷ 单次成本」，否则设 0（每次都查）。

### 12 小时无人值守台账（`scripts/122-logger.mjs`，只读采样）

2026-11-28 由旧护栏 `0x19994c6b…` 留下的一份完整记录，342 个采样、39,815 个 Lasna 块：

| 指标 | 起 | 止 |
|---|---|---|
| 候选 / 开火 | 7 / 7 | **17 / 17**（各 +10） |
| 自动补储备 | 3 次 | 10 次（+7） |
| 合约自己的余额 | 1.8938 lREACT | **0** |
| 欠费 | 0 | **0.015436 lREACT** |

**读法**：它自己盯了 3 小时（当时市场处于风暴期），开了 10 枪、自补 7 次，然后把燃料烧干；欠费之后被网络拉黑，剩下 9 小时**一条事件都没再处理**。

两个结论都写在这里：①「设一次就不用管」是真的——没有任何链下进程参与；②「不用管」不等于「不用喂」——**欠费即停摆，而且链上不会报错**。这也解释了为什么合约里要有 `setActive(false)` 刹车：燃料见底前主动停，比被拉黑干净。

---

## 控制台

```bash
node server/dashboard.mjs        # http://127.0.0.1:8791
```

- **看**：两边池子的绝对价格、价差、跨池成本对照、三个计数器、储备/欠费/余额、自补次数
- **看趋势**：SVG 分时图（蓝=池A、青=池B、橙色价差面积、红色虚线=跨池成本），窗口 1/4/12/24 小时，数据从源链成交重算
- **控**：开机 / 刹车 / 改地板与确认块数

---

## 合约

| 合约 | 链 | 地址 |
|---|---|---|
| `WindowGuardV3`（护栏，在跑） | Reactive Lasna (5318007) | `0x81b65db6ae4454739edcdd97b3dae345388ab009` |
| `RebalanceVault`（执行金库，在跑） | Ethereum Sepolia (11155111) | `0xfd9cc309d36747aeb04b35d1e36669f247407fd7` |
| `AutoBuyVault`（单向买入版，已停用，留作反面教材） | Ethereum Sepolia | `0x9a5d9fba1ee5f43f513254b66807c28dbffd9138` |
| 回调代理 | Ethereum Sepolia | `0xAa14d9Cd0f788Ca23d11805986C1d8bd035D23b4` |

护栏参数：地板 100 bps · 确认 2 块 · 冷却 600 块 · `CALLBACK_GAS 1.2M` · 自补间隔 0
金库参数：`autoSize=true`（按缺口定单量）· 净利下限 50 bps · 20 轮上限 · 冷却 300 块 · 推价上限 5% · 单轮硬顶 5 USDC

> **必须给金库在回调代理处缴储备**（`proxy.depositTo{value}(vault)`，0.0003 ETH 足够）。漏了不会报错，只会静默不投递（`DEST_IN_DEBT`）。

---

## 复现

```bash
npm install
node scripts/25-compile-contracts.mjs            # 编译
node scripts/119-preflight.mjs                   # 护栏上链前预检（必须）
node scripts/144-live-readiness.mjs              # 上线前七项核对（逐项 ✅/❌，含真实动作）
node scripts/150-deploy-rebalance.mjs            # 部署再平衡金库并量 gas
node scripts/152-wire-rebalance.mjs              # 接线：设参 → recorder → 缴储备 → 触发
node scripts/151-gas-vs-size.mjs                 # 量不同单笔规模下的 gas
node scripts/92-demo.mjs --wicks=2 --reals=2     # 一条命令跑 A/B（自动补储备）
node scripts/93-build-page.mjs                   # 生成账本页
node server/dashboard.mjs                        # 控制台 + 分时
node scripts/124-find-real-wicks.mjs --floor=30  # 复核真实市场里的穿针
```

前置检查统一在 `src/testnet/ensure-ready.mjs`：三本账（debt/reserves）、订阅预热（两个来源都要见过事件）、回调绑定。这三类失败在链上都是**静默的**。

---

## 边界（诚实说明）

- **22% 的净利是测试网产物**。Sepolia 的 WETH/USDC 是水龙头币，没有真实价值，也没有机器人来抢；主网同量级缺口一个块内就被吃平。本项目证明的是**机制闭环与链上记账**，不是收益率。
- **信号与动作必须同构**：早期版本用"相对价差"触发却做"单向买入"，等于隐性方向性下注，会买在被推高的价位上。这是本仓库保留 `AutoBuyVault` 的原因——反面教材。
- 演示用的 A/B 是**自建受控池**（Base Sepolia mock 代币）；真实市场数据只用于「机会寿命」与「穿针频率」的测量。
- 能挡住 **1 个块内**的穿针；**挡不住持续 ≥2 个块的操纵**。
- 真动作会比"看到就动"晚 `confirmBlocks × 出块时间`。
- 只看「活过几个块」，**不检查流动性**——薄池子一笔就能画出这种价格。
- 真实市场 24 小时只出现 2 次教科书式穿针，样本极少；不要据此推断发生率。
- **确认层只在快链成立**：Base Sepolia（200 ms 块）等 2 块 = 0.4 秒；以太坊 Sepolia（12 s 块）等 2 块 = 24 秒。
- **"防插针"对买方是不对称的**：实测 24 小时两根真实单块尖峰（5.87%、0.38%）**全是向下插的**——有人在砸盘。对买方而言那一瞬间是最便宜的成交机会，**是礼物不是风险**；而只看"缺口撑不撑得住"的护栏会把它和向上拉盘的假信号一起挡掉。要真正做到"只挡该挡的"，必须补**方向感知**（缺口由向下插针造成时放行）。
- **再平衡赚的是"两池不一致"，市场涨跌本身不产生收益**。累计实测：v1 五轮 0.853317 + v2 四轮 0.190017 ≈ **1.04 USDC**，每轮投入 1 USDC——吃到的是那 1 USDC 的 12–22%，不是那 23% 的总缺口。
- **算力（单量算法）不是瓶颈，资金才是**：见上文"单量"一节，最优单量在小资金下永远顶到上限。

## 目录

```
contracts/        WindowGuard(V3) / RebalanceVault / AutoBuyVault(反面教材) / Harness / LoopRecorder(Lite)
src/core/         取价、价差、报价、状态机、派生、RPC、采集、DB
src/testnet/      ensure-ready（三本账 + 预热 + 回调绑定）
server/           控制台后端（状态 / 分时 / 控制 / 再平衡盈亏）
web/              零构建前端（账本页 / 控制台）
scripts/          预检、部署、A/B、测量、分时、出图、再平衡接线
demo/             deck、逐字稿、控制台截图、真实市场曲线、A/B 报告
```

## License

MIT
