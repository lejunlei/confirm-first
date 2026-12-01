# Confirm First — 路演文案 v6

> 主轴纪律：**"set it and forget it" 只在三页出现**（1 Title 给承诺 / 5 Runs itself 给证明 / 10 Close 收尾），其余七页不提这句，各讲各的机制与证据。重复会稀释重点。
> 规范：`funder-deck` 逐页 ≤35 词 / 一页一主张 / 每个数字可追溯。
> 语言：英文口播（TTS）+ 中文对照（你审）。

---

## 主轴出现位置

| 页 | 是否出现 | 怎么用 |
|---|---|---|
| 1 Title | ✅ | 承诺本身 |
| 2 Problem | — | 只讲"现在的自动化是宠物"，不点口号 |
| 3 Measurement | — | 只给数据 |
| 4 The rule | — | 只讲两个参数是什么 |
| 5 Runs itself | ✅ | 用昨夜无人值守的 30 枪证明 |
| 6 The slot | — | 只讲动作可换，不升华 |
| 7 Money fenced | — | 只讲钱怎么被拦 |
| 8 Proof | — | 只给计数与利润 |
| 9 Limits | — | 只讲边界 |
| 10 Close | ✅ | 收在同一句 |

---

## 0 · 30 秒电梯稿

**EN**
> Automation today is a pet: you restart it, you top up its gas, and it still fires on signals already gone. Confirm First is a rule instead. Two numbers, set once. The checks, the refuelling and the brake live on-chain, and the action it triggers is a contract you can swap with one transaction.

**中文**：现在的自动化是只宠物——要重启、要喂燃料、要盯着。Confirm First 是一条规则：两个数字，设一次；判定、补燃料、刹车都在链上，触发的动作是一个能一笔交易就换掉的合约。

---

## 1 · Title ｜ 8 词 ✅主轴

**VO**
> Confirm First. Set two numbers, then forget it.

**屏**：`Set two numbers. Then forget it.` ／ `Confirm First` ／ leader address
**中文**：设两个数字，然后忘掉它。

---

## 2 · The problem ｜ 31 词

**VO**
> Automation today is a pet. You restart it, you top up its gas, and it still fires on signals already gone. Ninety-six percent die inside one block.

**屏**：`restart · top up · watch` ↔ `96% die in 1 block`
**中文**：现在的自动化是宠物：重启、看私钥、盯燃料——而它仍然对着已经消失的信号开枪。96% 的机会活不过一个块。

---

## 3 · The measurement ｜ 30 词

**VO**
> We measured this on Base mainnet: one hundred twenty-two real opportunities at a thousand dollars, over seventy-four hours. Ninety-six percent were gone inside one block.

**屏**：`122 opportunities · 74.5 h · $1,000` ／ `median lifetime 0 ms`
**中文**：主网上量过：74.5 小时、一千美元规模下 122 个真机会，96% 在一个块内消失，寿命中位数 0 毫秒。

---

## 4 · The rule ｜ 26 词

**VO**
> A floor in basis points, a confirmation depth in blocks. Two numbers, both read off the measurements. Nothing else to configure.

**屏**：`floor bps` ＋ `confirm depth` ＝ `2 numbers`
**中文**：一个基点地板、一个确认块数——两个数，从实测数据里选，不是拍的。没有别的要配。

---

## 5 · Runs itself ｜ 28 词 ✅主轴

**VO**
> Set it, then forget it. The subscription lives on Reactive, the guard refuels from its own balance, and last night it fired thirty times while nobody was watching.

**屏**：`subscriptions 2/2` ／ `self-refuelling` ／ `30 fires, unattended`
**中文**：设一次，然后忘掉它。订阅在 Reactive 上，护栏自己补燃料——昨夜它开了 30 枪，没人在看。

---

## 6 · The slot ｜ 31 词

**VO**
> The action is a separate contract. Point the guard somewhere else and the same rule drives a rebalance, a profit sweep, or a circuit breaker, and the switch costs one transaction.

**屏**：`setRecorder(new)` ／ `rebalance · sweep · breaker` ／ `guard unchanged`
**证据**：切换两条 tx（Lasna 块 9533048 / 9533056），护栏参数零改动。
**中文**：动作是另一个合约。把护栏指过去，同一套规则就驱动再平衡、利润归集或熔断——只要一笔交易。

---

## 7 · Money fenced ｜ 28 词

**VO**
> Every round is checked after it lands: below break-even, the whole trade reverts. Withdrawals are capped per transaction and per window. Breaking a rule freezes them.

**屏**：`break-even or revert` ／ `2 / tx · 5 / window` ／ `freeze on rule break`
**中文**：每轮成交后都验：低于保本线整笔回滚；出金按笔和按窗口双限额；触犯规则就冻结。

---

## 8 · Proof ｜ 30 词

**VO**
> Thirty fires, three refusals, so the wicks were rejected and the real moves executed. Across two executors: nine rounds, one USDC of profit, written by the contract, plus two switch transactions.

**屏**：`30 fired / 3 refused` ／ `9 rounds · 1.0433 USDC` ／ 三条 tx
**中文**：30 次开火、3 次拒绝——穿针被挡、真跌执行；两个执行器累计 9 轮、1.0433 USDC，合约自己记的账；外加两条切换 tx。

---

## 9 · Limits ｜ 32 词

**VO**
> Where it still needs you: fast chains only, since a slow one takes twenty-four seconds. It misses moves lasting a single block, has no sense of direction, and small size caps the trade.

**屏**：`fast chains` ／ `misses 1-block moves` ／ `no direction` ／ `size-bound`
**中文**：仍然需要人判断的地方：只在快链成立（慢链 24 秒）；只活一个块的机会会放掉；没有方向感知；小资金下单量受本金限制。

---

## 10 · Close ｜ 13 词 ✅主轴

**VO**
> Set two numbers, point it at an action, and stop supervising.

**屏**：`Set two numbers. Then forget it.` ／ repo ／ console URL
**中文**：设两个数字，指一个动作，然后别再盯着。

---

## 词数核对

| # | 页 | 词 | ≤35 | 主轴 |
|---|---|---|---|---|
| 1 | Title | 8 | ✅ | ✅ |
| 2 | Problem | 31 | ✅ | — |
| 3 | Measurement | 30 | ✅ | — |
| 4 | The rule | 26 | ✅ | — |
| 5 | Runs itself | 28 | ✅ | ✅ |
| 6 | Slot | 31 | ✅ | — |
| 7 | Fenced | 28 | ✅ | — |
| 8 | Proof | 30 | ✅ | — |
| 9 | Limits | 32 | ✅ | — |
| 10 | Close | 11 | ✅ | ✅ |

合计 **255 词** ≈ 1 分 47 秒（138 词/分），加 9 次停顿 5.4 秒与片头片尾 2.5 秒 ≈ **1 分 55 秒**；留出 65 秒余量。

---

## 数字出处表

| 数字 | 出处 |
|---|---|
| 122 / 96% / 中位 0 ms / 74.5h | `demo/ab-report.json`（Base 主网，297,000 个 V3 事件，$1,000，扣双边费与滑点） |
| 30 开火 / 3 拒绝 | 护栏 `0x81b65db6…` 的 `firedCount` / `expiredCount` |
| 9 轮 / 1.0433 USDC | 面板 `totalRounds` / `totalProfitUsdc`（含历史合约） |
| 两条切换 tx | `data/switch-test.json`（块 9533048 / 9533056） |
| 熔断 trips=1 | `data/breaker-test.json`、`data/breaker.log` |
| 2U/笔 · 5U/窗口 | 金库 `maxWithdrawPerTx` / `maxWithdrawPerWindow` |
| 24 秒（慢链） | 12 秒出块 × 2 |

---

## 评委问答（8 条）

**Q1：设完真的可以不管？**
可以不管"它在不在跑"，不能不管"它合不合你的意"。前者做完了：订阅在 Reactive、燃料自己补、冷却与记账在链上，昨夜 30 枪无人值守。后者靠参数与边界，就是第 9 页讲的东西。

**Q2：没人盯着，出事了谁拦？**
出金五条规则任一命中就冻结；监护人只能冻结不能转钱；成交后三条不变量（保本线、双腿配平、账目恒等）任一不满足整笔回滚。"没人盯"不等于"没人拦"。

**Q3：和 cron 的本质区别？**
cron 是"到点执行"，我们是"条件证明自己存在才执行"。前者要一台机器活着，后者只要一条订阅存在。

**Q4：改主意怎么办？**
改参数一笔交易，换动作也是一笔——`setRecorder`。我们真做过：同一护栏先跑再平衡，切到熔断，再切回来，护栏一字节没动。

**Q5：两个块会不会错过机会？**
会，而且量过——只活一个块的机会会被一起放掉。这是明码标价的取舍，两个块在 Base 上只花 0.4 秒。

**Q6：确认逻辑凭什么可信？**
候选、拒绝、开火都是链上事件；成交后三条断言；把净利下限故意设成 50%，那一轮必须回滚且本金不动——跑过。

**Q7：测试网没收益，价值在哪？**
价值在机制与账本：机会存活分布、拒绝率、每轮成本、出金护栏，都能在主网原样复用。收益要等资金规模。

**Q8：只能看一样看什么？**
`subscriptions 2/2` 和决策台账——一个证明它在盯，一个证明它拒绝了什么。
