# Confirm First — 文案全文（现状快照）

> 抓取时间：2026-11-29 夜。三处来源：`demo/script-en-zh.md`（视频逐字稿）、`web/landing.html`（落地页）、`web/dashboard.html`（控制台）。

---

## 一、视频逐字稿（9 段，EN 给 TTS + 中文给你审）

**S1 · 封面（约 12 秒）**
> Most automations fail the same way: they fire on a signal that is already gone. Confirm First waits for the signal to prove itself — and then trades the gap, instead of betting on a direction.

大多数自动化的死法是同一个——对着已经消失的信号开枪。它等信号自己证明自己，然后去收那个缺口，而不是押一个方向。

**S2 · 主网数据（约 18 秒）**
> We rebuilt every opportunity from real chain data: one hundred twenty-two of them at a thousand dollar size. Ninety-six percent vanish inside a single block. The median lifetime is zero milliseconds.

用真实链上数据重建机会——一千美元规模下 122 个，96% 在一个块内消失，寿命中位数 0 毫秒。

**S3 · 迟到的代价（约 20 秒）**
> Here is the price of being late. No delay: eighty percent still profitable. Twenty blocks: thirty-seven. On Base a block is a fifth of a second, so two blocks of confirmation cost only four tenths of a second.

不延迟 80% 能赚，晚 20 个块只剩 37%。Base 上一个块 0.2 秒，所以确认 2 个块只花 0.4 秒。

**S4 · 三步机制（约 16 秒）**
> The flow has three steps. A condition opens a candidate; nothing executes. It must survive N blocks — if it dies, it was a fake signal and we spend nothing. Then we act: one atomic round trip, buy on the cheap pool, sell on the expensive one. No directional bet.

三步——条件出现只开候选不执行；必须撑过 N 个块，撑不住就判假信号、零成本；撑住了才动手，动作是一次原子往返：便宜池买、贵池卖，不做方向性押注。

**S5 · 链上账本（约 18 秒）**
> Everything is on-chain and auditable. Five rebalance rounds, each netting about twenty-two hundred basis points after both pool fees, four hundred thirty-four thousand gas inside the callback, and eighty-five hundredths of a USDC of profit written by the contract itself.

全部上链可审计——5 轮再平衡，每轮净利约 2273bps（已扣双边手续费），回调内耗 43.4 万 gas，合约自己记账盈利 0.8533 USDC。

**S6 · A/B 对照（约 20 秒）**
> Here is the difference, measured on a live testnet. Two wicks: the gap opened and closed inside one block, and the guard rejected both. Two real moves that held for three blocks: the guard fired. A naive bot would have pulled the trigger eight times in the same run.

这是真实测试网上的差别——两次穿针（缺口在一个块内张开又闭合）全被拒；两次维持三块的真跌都执行了。同样这批操作，naive 会开 8 次枪。

**S7 · 真实市场（约 22 秒）**
> Real market, twenty-four hours, two pools: the median gap is eighteen basis points and it sits there for hours, because the thin pool lags. In a deep market the same gap dies in zero milliseconds — the window has to be read from data, not guessed.

24 小时、两只真实池子：价差中位 18bps，而且一挂几小时（薄池子滞后）。深市场里同样的缺口只活 0 毫秒——所以确认窗口必须从数据里读，不能拍脑袋。

**S8 · 代价（约 22 秒）**
> And the honest price. Two blocks is four tenths of a second on Base, but twenty-four seconds on a slow chain. Every evaluation costs a little on Lasna, and running out of fuel gets you silently blacklisted. A real move that lasts a single block is rejected too. And on a thin market the gap can be an artefact — we saw twenty-three percent that nobody arbed.

诚实说代价——确认 2 块在 Base 上是 0.4 秒、在 12 秒块链上是 24 秒；每次判定在 Lasna 上花一点钱，燃料烧干会被静默拉黑；只活一个块的真机会也会被当成穿针放掉；薄市场的缺口可能是假象——我们见过 23% 的缺口无人问津。

**S9 · 收尾（约 10 秒）**
> Most automations don't lose on strategy. They lose on the trade they should never have made — or on the right signal traded the wrong way. Confirm First makes both calls on-chain, before the money moves.

大多数自动化不是死在策略上，是死在"本就不该做的那笔"上——或者死在"信号对了、动作错了"上。它在钱动之前把这两个判断都做在链上。

**合计：393 词 ≈ 163 秒（含页面停顿约 2 分 48 秒）**

---

## 二、落地页全文（`/`）

**首屏**
- H1：*A guard that keeps a record of everything it refused.*
- 副：Set two numbers — a floor and a confirmation depth — then forget it. Most automation fires the moment a condition appears and needs a bot kept alive to do it. This one opens a candidate, waits for the condition to survive a set number of blocks, and only then acts once, atomically. When the condition dies first, nothing is spent and the refusal is written to the chain.
- 按钮：Open console ／ Read the numbers ／ Source

**侧栏（"现在"）**：Lasna block ／ Spread now ／ Last decision ／ Last 32 blocks（心跳条）

**① Ninety-six out of a hundred die before the next block**
> We rebuilt every opportunity in 74.5 hours of Base mainnet — 297,000 Uniswap V3 events, priced after both fees and slippage. 122 were genuinely profitable at $1,000 size. Then we measured how long each one lived.
- 决策配比条：29 acted ／ 2 refused ／ 0 still open（青绿/橙）
- 存活率：survives 1 block 12% ／ 2 blocks 4% ／ 3 blocks 0% ／ 中位 0 ms

**② Three blocks of waiting, one moment of action**
- block 0 — The gap crosses your floor. A candidate is recorded on-chain and nothing else happens.（cost: one evaluation）
- blocks 1…N — Still above the floor? Keep waiting. Falls back? The candidate expires, at the cost of the decision alone.
- block N+1 — It survived. One callback, one round trip: buy the cheap pool, sell the expensive one inside the same transaction.
- 注：Waiting is affordable on a fast chain: two blocks is four tenths of a second on Base. On a twelve-second chain the same rule costs twenty-four seconds, which is why this belongs on fast chains and thin markets only.

**③ Set two numbers. Then forget it.**
> There is no bot to keep alive and no cron to babysit. The subscription lives on the Reactive network, the guard refuels itself from its own balance, and the brake is one on-chain call. What you configure is a rule, not a process.
- set once — A floor in basis points and a confirmation depth in blocks. Two numbers, chosen from measured data rather than guessed.（no redeploy）
- runs itself — Subscriptions, candidate bookkeeping, refuelling and cooldown all live on-chain. Nothing to restart, nothing to supervise.（0 processes）
- swap the strategy — The action is a separate contract. Point the guard at a different executor and the same confirmation rule drives a different strategy — buy the dip, take profit, or rebalance two pools.（1 transaction）
- 注：This is not a thought experiment. Two different executors have already run behind the same guard: a one-sided buyer, then an atomic two-leg rebalancer. Switching cost was a single setRecorder call; the guard contract did not change.

**④ Everything below is read from the chain while you watch**
> The spread is recomputed from real swap events. The two pools are the same pair at different fee tiers, so their disagreement is the whole signal.
- 图表 + A/B：gap 4% → 0.05% in one block（refused）×2 ／ gap holds three blocks（acted）×2 ；"A bot that fires on first sight would have acted eight times in the same run."
- 资金护栏：round below break-even → reverts whole ／ price move per leg → capped 5% ／ withdrawals → 2 / tx · 5 / window ／ any rule broken → all outflows freeze
- 注：A guardian key can freeze withdrawals but can never move money. The owner key is capped, not omnipotent.

**⑤ What it cannot do**
- fast chains only ／ misses short moves ／ blind to direction ／ size-bound ／ earns nothing here（五条）

---

## 三、控制台文案要点（`/console`）

- 顶栏：Confirm First · console · live · subscriptions 2/2 · Lasna #… ／ 页签 Live build / Throttled / Optimized / Legacy ／ repo
- 第一排：Spread（above cost / below cost）／ Pool A price 0.05% ／ Pool B price 0.30% ／ Signals found
- 第二排：Rejected as fake ／ Executed（fire rate）／ Reserves / debt ／ Contract balance（top-ups）
- 金库排：Rounds（incl. previous builds）／ Cumulative profit ／ Last round ／ Blocked by gates ／ Vault USDC ／ Trade size（auto · idle）
- **Strategy slot**：Atomic rebalance（active）／ Profit sweep ／ Circuit breaker ＋ 参数编辑器
- 图表：History ／ 1h·4h·12h·24h ／ Line·Candles ／ 图例（Pool A / Pool B / Spread / Cross-pool cost）
- Controls：Start (subscribe) ／ Stop (unsubscribe) ／ Floor bps ／ Confirm blocks ／ Apply
- Recent events：Type ／ Lasna block ／ Args ／ tx

---

## 四、与"赛题二定位"的偏差（要改的地方）

| # | 位置 | 现状 | 问题 | 建议 |
|---|---|---|---|---|
| 1 | 逐字稿 S4 | 动作只讲"原子往返" | 没提"策略是插槽" | 加一句 "the action itself is a swappable contract" |
| 2 | 逐字稿 S5 | "5 轮 / 0.8533 USDC / 434k gas" | **数字过时**（累计 9 轮 / 1.0433；当前金库 0 轮） | 改成累计口径并注明"两个执行器" |
| 3 | 逐字稿 S9 | 只讲"两个判断" | **完全没提 set-and-forget** | 结尾补"set two numbers and stop supervising" |
| 4 | 落地页 ③ | "a one-sided buyer, then an atomic two-leg rebalancer" | 单向买入已被撤下 | 改成三例：rebalance / profit sweep / circuit breaker |
| 5 | 落地页 ③ | "buy the dip, take profit, or rebalance two pools" | 与实际预设不符（利润归集、熔断） | 改成 "rebalance, sweep profit, or trip a circuit breaker" |
| 6 | 控制台 | 金库排无出金额度 | 出金五条规则看不见 | 加 `Outflow` 格（2U / tx · 5U / window · OK/FROZEN） |
