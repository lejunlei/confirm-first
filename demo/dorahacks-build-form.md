# DoraHacks「Create a new Build」填写稿

对照表单字段，逐项复制。

---

## 1. Logo

用 `demo/logo-confirm-first.png`（512×512，白底，墨色 CF 字母 + 一条青色确认线）。

## 2. Name of your Build

```
Confirm First
```

## 3. Brief description of this Build

（一行，尽量短）

```
A guard that only acts after the signal proves it can survive.
```

## 4. Tags

```
DeFi · Reactive Network · Smart Contracts · Automation · Ethereum · Trading
```

## 5. Introduce your team

```
Solo builder. I write contracts and the tooling around them, and I prefer measuring a market before automating it — the numbers in this entry come from a 74.5-hour replay I ran on Base mainnet, not from a pitch deck. Confirm First is the guard I wanted for my own automation and could not find.
```

## 6. GitHub Repo

```
https://github.com/lejunlei/confirm-first
```

## 7. Video

表单只接受链接，且明确写了可以是 **YouTube / Vimeo / Loom / 直接 .mp4 文件**。（见文末"视频放哪"）

---

## 8. Describe your Build（正文，五段，直接全选粘贴）

**The problem**

Automation usually fails on false signals, not on missed ones. A price prints an opportunity and is gone by the time your transaction lands, so an automation that fires on the print spends most of its ammunition on a target that has already moved.

I measured how long the opportunity actually lasts. I replayed 74.5 hours of Base mainnet — about 283,000 in-scope Uniswap V3 events on one WETH/USDC pair — and kept only the gaps that stayed profitable after both fees and slippage at a $1,000 size. 122 of them were real. The median lifetime was 0 ms. 12% survived one block, 4% survived two, none survived three. 88% never see their first block. The replay script and the resulting numbers are in the repository, so the claim can be recomputed rather than trusted.

**How it works**

A Reactive Contract on Lasna (`0x81b65db6ae4454739edcdd97b3dae345388ab009`) subscribes to two Uniswap V3 pools on Ethereum Sepolia — 0.05% at `0x3289680dD4d6C10bb19b899729cda5eEF58AEfF1` and 0.30% at `0x6Ce0896eAE6D4BD668fDe41BB784548fb8F59b50`, with 35 bps of hard cost between them.

When the gap crosses the floor, the guard opens a candidate and records it. It does not execute. If the gap is still there on the next source block it keeps waiting. Only when it has held for `confirmBlocks` does it fire once, through a callback into whatever executor address sits in `setRecorder(address)`. If the gap falls back below the floor first, the candidate expires and nothing is spent.

The value of that wait is measured, not asserted: the delay is chosen from a curve of "still profitable after N blocks", so `confirmBlocks` is a trade-off point on a line the operator can see.

**Key features**

- **Confirmation instead of reaction.** Candidate → survival → one shot. The three counters (`candidateCount`, `expiredCount`, `firedCount`) are the product's ledger and they live on chain.
- **The action is swappable.** The guard calls an address slot, not hardcoded logic. Three executors ship with it: an atomic cross-pool rebalance (in use), a profit sweep, and a circuit breaker that pauses a downstream contract. Switching is one transaction; the guard is not redeployed and its parameters do not change.
- **Money is fenced.** Five withdrawal rules freeze the vault instead of reverting, so a freeze is a visible state rather than a failed transaction. A guardian can freeze but can never move funds.
- **It keeps its own books.** Fires, refusals, rounds and per-round return are readable without trusting an off-chain dashboard.

**Tech stack**

Solidity 0.8.29 (guard, three executors, a pausable demo target), Reactive Contracts on Lasna subscribing to Ethereum Sepolia, Uniswap V3 `slot0()` for pricing instead of an external quoter, Node 24 with viem for deployment and tooling, plain JSON-RPC for log collection, and a dependency-free HTML console for the live ledger.

**Hackathon requirements**

Source event → Reactive → callback, one full loop, 1 block of latency:

- Source swap, Sepolia block 12,236,672: [`0x5cc55a5c…`](https://sepolia.etherscan.io/tx/0x5cc55a5c42025dd5ba1aeb91467c4b8ca653425efad9fbcafa057c9a619305c7)
- Reactive transaction, Lasna block 9,534,310: [`0x5687bf86…`](https://lasna.reactscan.net/tx/0x5687bf862fb22f0f60b3772fcac59c98ab23519ea3617bc72aefc79b7502ceba)
- Callback, Sepolia block 12,236,673, 859,318 gas, target = circuit breaker: [`0x90faafe0…`](https://sepolia.etherscan.io/tx/0x90faafe0854ab02dcca245d14d9f5b37dbfd672e137954b6c76de96f9f68ada8)

Strategy slot switched both ways, one transaction each, guard untouched: [`0x00b02cdd…`](https://lasna.reactscan.net/tx/0x00b02cdddcfc2eeb3c419e9e730fa8eb352842f26d3519c7895558fb5a605a87) · [`0x7e0ae886…`](https://lasna.reactscan.net/tx/0x7e0ae886b3081f59da28670b0a2c3a9683bdcc596668a792085446720b364ffe)

Deployed contracts

| Role | Chain | Address |
|---|---|---|
| Guard (Reactive Contract) | Reactive Lasna 5318007 | `0x81b65db6ae4454739edcdd97b3dae345388ab009` |
| Atomic cross-pool rebalance | Ethereum Sepolia | `0xdd22f747ba50dc9cc0e2a4793b17d5c5ad351578` |
| Profit sweep | Ethereum Sepolia | `0x48dae23e6c299f9bd0ce3fc333088c363d678f31` |
| Circuit breaker | Ethereum Sepolia | `0x895eb804b8255386011cc45055117afc1bef37f5` |
| Pausable demo target | Ethereum Sepolia | `0xbb7a8eec62154b7395c16473988ff17a80cfa129` |

On-chain ledger at submission: 30 fires, 3 refusals, 9 rounds — about 12% per round on average if each round used 1 USDC — and 2 switch transactions. Machine-readable copy of all of the above: `demo/evidence.json`.

Two limits, stated up front. It needs fast chains: two blocks is 0.4 s on Base and 24 s on a twelve-second chain, where the wait costs more than the signal is worth. And it only measures survival — it does not inspect liquidity and has no direction awareness, so it stops a one-block flash, not a sustained manipulation. At this scale the binding constraint is capital, not the algorithm.

---

## 视频放哪（表单只收链接，三选一）

| 方案 | 做法 | 代价 |
|---|---|---|
| **A · YouTube 不公开** | 传 5.4 MB mp4，可见性选 Unlisted，贴链接 | 最稳，评委点开就能播；需要 Google 账号 |
| **B · Loom** | 直接传，链接可播 | 表单点名支持；有免费额度限制 |
| **C · 直接 .mp4 链接** | 需要一个能公开直链的 mp4（例如放在仓库 docs 或对象存储） | 表单允许，但评委要下载；仓库已经按你的要求不放视频了 |

推荐 A。
