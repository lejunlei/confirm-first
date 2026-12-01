# Confirm First — submission pack

Track 2 · Set It and Forget It · Reactive Omni Buildathon · deadline 2026-12-05

Paste the sections below into the DoraHacks BUIDL form. Every number here is traceable to a file or a transaction listed at the bottom.

---

## Project name

Confirm First

## One-line description

A guard that only acts after the signal proves it can survive — set two numbers, then forget it.

## Track

Track 2 — Set It and Forget It

---

## The problem

Personal automation usually fails on false signals, not on missed ones. A price prints an opportunity and is gone by the time your transaction lands. We measured how long the opportunity actually lasts.

Replaying **74.5 hours of Base mainnet** — about **283,000 in-scope Uniswap V3 events** on one WETH/USDC pair — and keeping only gaps that stay profitable *after both fees and slippage* at a $1,000 size, there were **122 real opportunities**:

| Lifetime | Share |
|---|---|
| median | **0 ms** |
| survives 1 block | 12% |
| survives 2 blocks | 4% |
| survives 3 blocks | 0% |

**88% never survive their first block.** An automation that fires on the print spends 88% of its ammunition on a target that has already moved.

## What it does

`WindowGuard` is a Reactive Contract on Lasna that subscribes to two Uniswap V3 pools on Ethereum Sepolia. It decides one thing: how long the gap has to hold.

```
gap >= minGapBps      -> open a candidate, record only, never execute
still there, next block -> keep waiting
survives confirmBlocks -> fire once (callback into the executor)
falls back below floor -> expire, nothing is spent
```

Three parts:

1. **Judgement** — candidate → confirmation → one shot. `candidateCount / expiredCount / firedCount` live on chain.
2. **Swappable executor** — the guard calls whatever address is in `setRecorder(address)`. Three presets shipped: atomic cross-pool rebalance (current), profit sweep, circuit breaker. Switching is one transaction; the guard itself is not redeployed or changed.
3. **Outflow guard** — five withdrawal rules that freeze the vault instead of reverting, so a freeze is a persisted state, not a failed transaction.

## Proof it runs

One full loop, source event → Reactive → callback, 1 block of latency:

| Step | Where | Transaction |
|---|---|---|
| 1. Source swap | Sepolia 12,236,672 | [`0x5cc55a5c…`](https://sepolia.etherscan.io/tx/0x5cc55a5c42025dd5ba1aeb91467c4b8ca653425efad9fbcafa057c9a619305c7) |
| 2. Reactive transaction | Lasna 9,534,310 | [`0x5687bf86…`](https://lasna.reactscan.net/tx/0x5687bf862fb22f0f60b3772fcac59c98ab23519ea3617bc72aefc79b7502ceba) |
| 3. Callback, gas 859,318, target = circuit breaker | Sepolia 12,236,673 | [`0x90faafe0…`](https://sepolia.etherscan.io/tx/0x90faafe0854ab02dcca245d14d9f5b37dbfd672e137954b6c76de96f9f68ada8) |

Strategy slot, switched with one transaction each way, guard parameters unchanged:

- [`0x00b02cdd…`](https://lasna.reactscan.net/tx/0x00b02cdddcfc2eeb3c419e9e730fa8eb352842f26d3519c7895558fb5a605a87) — rebalance → circuit breaker (Lasna 9,533,048)
- [`0x7e0ae886…`](https://lasna.reactscan.net/tx/0x7e0ae886b3081f59da28670b0a2c3a9683bdcc596668a792085446720b364ffe) — back to rebalance (Lasna 9,533,056)

Ledger as of submission: **30 fires, 3 refusals, 9 rounds**, about **12% per round** on average if each round used 1 USDC, 2 switch transactions. All counters are readable on chain.

## Deployed contracts

| Role | Chain | Address |
|---|---|---|
| Guard (Reactive Contract) | Reactive Lasna 5318007 | `0x81b65db6ae4454739edcdd97b3dae345388ab009` |
| Executor: atomic rebalance | Ethereum Sepolia | `0xdd22f747ba50dc9cc0e2a4793b17d5c5ad351578` |
| Executor: profit sweep | Ethereum Sepolia | `0x48dae23e6c299f9bd0ce3fc333088c363d678f31` |
| Executor: circuit breaker | Ethereum Sepolia | `0x895eb804b8255386011cc45055117afc1bef37f5` |
| Pausable demo target | Ethereum Sepolia | `0xbb7a8eec62154b7395c16473988ff17a80cfa129` |

## What it can't do

1. **It needs fast chains.** Two blocks is 0.4 s on Base and 24 s on a 12-second chain, so on a slow chain the wait costs more than the signal is worth.
2. **It only measures survival.** It checks whether a gap held for N blocks; it does not inspect liquidity and has no direction awareness. It stops a one-block flash, not a sustained manipulation.
3. **Capital is the binding constraint, not the algorithm.** Optimal size always hits the capital cap at this scale, because the trade is tiny relative to pool depth.

## Links

- Repository: https://github.com/lejunlei/confirm-first
- Evidence, machine-readable: [`demo/evidence.json`](demo/evidence.json)
- Video script and per-shot timeline (the numbers on screen): [`demo/video-handoff-final.md`](demo/video-handoff-final.md)
- Demo video: attached to this DoraHacks entry (2:16)

## Reproduce

```bash
node scripts/25-compile-contracts.mjs          # compile
node scripts/144-live-readiness.mjs            # 7 pre-flight checks
node scripts/191-evidence.mjs                  # re-collect the three-leg evidence
node scripts/203-fuel-check.mjs                # reserves / debt / balance
```

`src/testnet/ensure-ready.mjs` is called first by every driver: it settles the three ledgers, warms the subscriptions and verifies the callback binding — all four failure modes are silent on chain.
